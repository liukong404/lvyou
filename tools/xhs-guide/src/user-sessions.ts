import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeCookie, parseCookiePairs } from './cookie.js';
import { GuideError } from './errors.js';
import type { SessionStatus } from './types.js';

/** 安装/设备级用户标识：由 App 生成并随请求头发送。 */
export const USER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

interface CachedSession {
  cookie: string | null;
  updatedAt: string | null;
}

interface StoredEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
  updatedAt: string;
}

async function writePrivateFile(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, content, { encoding: 'utf8', mode: 0o600 });
  await rename(temp, file);
}

export function requireUserId(value: unknown): string {
  if (typeof value !== 'string' || !USER_ID_PATTERN.test(value.trim())) {
    throw new GuideError('BAD_REQUEST', '用户标识无效');
  }
  return value.trim();
}

/**
 * 每用户小红书登录态：独立加密文件 + 内存缓存。
 * Cookie 用 AES-256-GCM 加密后落盘，密钥只存在网关数据目录（0600）；
 * 任何接口只返回 SessionStatus（是否登录、是否含 a1/web_session），不回显 Cookie。
 */
export class UserSessionStore {
  private key: Buffer | null = null;
  private readonly cache = new Map<string, CachedSession>();

  constructor(private readonly dataDir: string) {}

  async init(): Promise<void> {
    if (this.key) return;
    const keyFile = path.join(this.dataDir, 'user-sessions.key');
    let existing: Buffer | null = null;
    try {
      const raw = (await readFile(keyFile, 'utf8')).trim();
      existing = Buffer.from(raw, 'base64');
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error;
    }
    if (existing) {
      if (existing.length !== 32) {
        throw new GuideError('CONFIG', '用户会话密钥文件损坏，无法读取用户小红书登录态');
      }
      this.key = existing;
      return;
    }
    await mkdir(this.dataDir, { recursive: true });
    const created = randomBytes(32);
    await writePrivateFile(keyFile, created.toString('base64'));
    this.key = created;
  }

  private async keyBuffer(): Promise<Buffer> {
    if (!this.key) await this.init();
    return this.key as Buffer;
  }

  private sessionFile(userId: string): string {
    return path.join(this.dataDir, 'user-sessions', `${userId}.json`);
  }

  async getCookie(userIdInput: string): Promise<string | null> {
    const userId = requireUserId(userIdInput);
    const cached = this.cache.get(userId);
    if (cached) return cached.cookie;
    let raw: string;
    try {
      raw = await readFile(this.sessionFile(userId), 'utf8');
    } catch {
      this.cache.set(userId, { cookie: null, updatedAt: null });
      return null;
    }
    try {
      const envelope = JSON.parse(raw) as StoredEnvelope;
      if (
        envelope?.v !== 1 ||
        envelope.alg !== 'aes-256-gcm' ||
        typeof envelope.iv !== 'string' ||
        typeof envelope.tag !== 'string' ||
        typeof envelope.data !== 'string'
      ) {
        throw new Error('invalid envelope');
      }
      const key = await this.keyBuffer();
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const cookie = Buffer.concat([
        decipher.update(Buffer.from(envelope.data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      const normalized = normalizeCookie(cookie);
      this.cache.set(userId, {
        cookie: normalized,
        updatedAt: typeof envelope.updatedAt === 'string' ? envelope.updatedAt : null,
      });
      return normalized;
    } catch {
      // 文件损坏或密钥变更时按未登录处理；不覆盖原文件，等待用户重新登录写入。
      this.cache.set(userId, { cookie: null, updatedAt: null });
      return null;
    }
  }

  async setCookie(userIdInput: string, input: string): Promise<SessionStatus> {
    const userId = requireUserId(userIdInput);
    const cookie = normalizeCookie(input);
    const key = await this.keyBuffer();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(cookie, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const updatedAt = new Date().toISOString();
    await mkdir(path.join(this.dataDir, 'user-sessions'), { recursive: true, mode: 0o700 });
    await writePrivateFile(
      this.sessionFile(userId),
      JSON.stringify(
        {
          v: 1,
          alg: 'aes-256-gcm',
          iv: iv.toString('base64'),
          tag: tag.toString('base64'),
          data: data.toString('base64'),
          updatedAt,
        },
        null,
        2,
      ),
    );
    this.cache.set(userId, { cookie, updatedAt });
    return this.toStatus(cookie, updatedAt);
  }

  async clear(userIdInput: string): Promise<SessionStatus> {
    const userId = requireUserId(userIdInput);
    this.cache.set(userId, { cookie: null, updatedAt: null });
    await rm(this.sessionFile(userId), { force: true });
    return this.toStatus(null, null);
  }

  async status(userIdInput: string): Promise<SessionStatus> {
    const userId = requireUserId(userIdInput);
    const cookie = await this.getCookie(userId);
    const cached = this.cache.get(userId);
    return this.toStatus(cookie, cached?.updatedAt ?? null);
  }

  private toStatus(cookie: string | null, updatedAt: string | null): SessionStatus {
    const pairs = cookie ? parseCookiePairs(cookie) : new Map<string, string>();
    return {
      configured: Boolean(cookie),
      hasA1: Boolean(pairs.get('a1')),
      hasWebSession: Boolean(pairs.get('web_session')),
      source: cookie ? 'file' : 'none',
      updatedAt,
    };
  }
}
