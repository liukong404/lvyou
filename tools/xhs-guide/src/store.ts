import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import type { TripPack } from '@lvyou/core';
import { normalizeCookie, parseCookiePairs } from './cookie.js';
import { GuideError } from './errors.js';
import type { GuideConfig, SessionStatus } from './types.js';

async function writePrivateFile(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, content, { encoding: 'utf8', mode: 0o600 });
  await rename(temp, file);
}

export class SessionStore {
  private cookie: string | null = null;
  private source: SessionStatus['source'] = 'none';
  private updatedAt: string | null = null;
  private initialized = false;

  constructor(
    private readonly dataDir: string,
    private readonly envCookie: string | null,
  ) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    if (this.envCookie) {
      this.cookie = normalizeCookie(this.envCookie);
      this.source = 'env';
      return;
    }
    try {
      const raw = JSON.parse(await readFile(this.sessionFile(), 'utf8')) as { cookie?: unknown; updatedAt?: unknown };
      if (typeof raw.cookie === 'string' && raw.cookie.trim()) {
        this.cookie = normalizeCookie(raw.cookie);
        this.source = 'file';
        this.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
      }
    } catch {
      // 首次运行或文件损坏时视为未登录，不覆盖后续设置。
      this.cookie = null;
      this.source = 'none';
    }
  }

  getCookie(): string | null {
    return this.envCookie ? normalizeCookie(this.envCookie) : this.cookie;
  }

  status(): SessionStatus {
    const cookie = this.getCookie();
    const pairs = cookie ? parseCookiePairs(cookie) : new Map<string, string>();
    return {
      configured: Boolean(cookie),
      hasA1: Boolean(pairs.get('a1')),
      hasWebSession: Boolean(pairs.get('web_session')),
      source: this.envCookie ? 'env' : this.source,
      updatedAt: this.updatedAt,
    };
  }

  async setCookie(input: string): Promise<SessionStatus> {
    if (this.envCookie) {
      throw new GuideError('CONFIG', '当前登录态由环境变量 XHS_COOKIE 提供；请改环境变量或移除后重启网关');
    }
    const cookie = normalizeCookie(input);
    this.cookie = cookie;
    this.source = 'file';
    this.updatedAt = new Date().toISOString();
    await writePrivateFile(this.sessionFile(), JSON.stringify({ cookie, updatedAt: this.updatedAt }, null, 2));
    return this.status();
  }

  async clear(): Promise<SessionStatus> {
    if (this.envCookie) {
      throw new GuideError('CONFIG', '当前登录态由环境变量 XHS_COOKIE 提供，无法从网关移除');
    }
    this.cookie = null;
    this.source = 'none';
    this.updatedAt = null;
    await rm(this.sessionFile(), { force: true });
    return this.status();
  }

  private sessionFile(): string {
    return path.join(this.dataDir, 'session.json');
  }
}

/** 网关 token 可由环境变量提供，否则首次启动生成并只存在本机数据目录。 */
export async function loadGatewayToken(config: GuideConfig): Promise<string> {
  if (config.token) return config.token;
  const file = path.join(config.dataDir, 'gateway.json');
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as { token?: unknown };
    if (typeof raw.token === 'string' && raw.token.length >= 16) return raw.token;
  } catch {
    // 生成新 token。
  }
  const token = randomBytes(24).toString('hex');
  await writePrivateFile(file, JSON.stringify({ token }, null, 2));
  return token;
}

const DRAFT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const IMAGE_FILE_RE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*)\.(?:webp|png|jpg|jpeg)$/;

export interface StoredDraft {
  id: string;
  pack: TripPack;
  images: Record<string, Uint8Array>;
}

export class DraftStore {
  constructor(private readonly dataDir: string) {}

  async save(pack: TripPack, images: Record<string, Uint8Array>): Promise<void> {
    const id = pack.trip.id;
    this.assertId(id);
    const directory = this.draftDir(id);
    await rm(path.join(directory, 'images'), { recursive: true, force: true });
    await mkdir(path.join(directory, 'images'), { recursive: true });
    for (const [imagePath, bytes] of Object.entries(images)) {
      const name = imagePath.replace(/^images\//, '');
      if (!IMAGE_FILE_RE.test(name)) throw new GuideError('PACK_INVALID', `图片路径不安全：${imagePath}`);
      await writeFile(path.join(directory, 'images', name), bytes);
    }
    await writePrivateFile(path.join(directory, 'pack.json'), JSON.stringify(pack, null, 2));
  }

  async read(id: string): Promise<StoredDraft> {
    this.assertId(id);
    const directory = this.draftDir(id);
    let pack: TripPack;
    try {
      pack = JSON.parse(await readFile(path.join(directory, 'pack.json'), 'utf8')) as TripPack;
    } catch {
      throw new GuideError('DRAFT_NOT_FOUND', '攻略草稿不存在或已被清理');
    }
    const images: Record<string, Uint8Array> = {};
    try {
      const files = await readdir(path.join(directory, 'images'));
      for (const file of files) {
        if (!IMAGE_FILE_RE.test(file)) continue;
        images[`images/${file}`] = new Uint8Array(await readFile(path.join(directory, 'images', file)));
      }
    } catch {
      // 没有图片的草稿也是合法草稿。
    }
    return { id, pack, images };
  }

  async zip(id: string): Promise<Uint8Array> {
    const draft = await this.read(id);
    const entries: Record<string, Uint8Array> = {
      'pack.json': strToU8(JSON.stringify(draft.pack, null, 2)),
    };
    for (const [imagePath, bytes] of Object.entries(draft.images)) entries[imagePath] = bytes;
    return zipSync(entries);
  }

  async delete(id: string): Promise<void> {
    this.assertId(id);
    await rm(this.draftDir(id), { recursive: true, force: true });
  }

  private draftDir(id: string): string {
    const root = path.resolve(this.dataDir, 'drafts');
    const directory = path.resolve(root, id);
    if (!directory.startsWith(root + path.sep)) throw new GuideError('BAD_REQUEST', '草稿 ID 不安全');
    return directory;
  }

  private assertId(id: string): void {
    if (!DRAFT_ID_RE.test(id)) throw new GuideError('BAD_REQUEST', '草稿 ID 格式不正确');
  }
}
