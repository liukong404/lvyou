import { mkdir, chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { GuideError } from './errors.js';
import { OpenAiCompatibleClient } from './llm.js';
import type { LlmClient } from './llm.js';
import type { LlmRuntime } from './llm-runtime.js';
import { MODEL_PROVIDERS, findProvider, providerIdForBaseUrl } from './providers.js';
import type { GuideConfig, GuideLlmConfig } from './types.js';

export interface ModelConfigView {
  configured: boolean;
  provider: string | null;
  providerName: string | null;
  baseUrl: string | null;
  model: string | null;
  timeoutMs: number | null;
  hasApiKey: boolean;
}

export interface ModelConfigInput {
  provider?: unknown;
  baseUrl?: unknown;
  model?: unknown;
  apiKey?: unknown;
  timeoutMs?: unknown;
}

const MAX_KEY_LENGTH = 512;
const MAX_BASE_URL_LENGTH = 500;
const MAX_MODEL_LENGTH = 120;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 600_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function trimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** 只接受 http/https 的 OpenAI 兼容端点；去掉 query/hash 与尾斜杠。 */
export function normalizeModelBaseUrl(value: unknown): string {
  const raw = trimmedString(value);
  if (!raw) throw new GuideError('BAD_REQUEST', '模型服务地址不能为空');
  if (raw.length > MAX_BASE_URL_LENGTH) throw new GuideError('BAD_REQUEST', '模型服务地址过长');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new GuideError('BAD_REQUEST', '模型服务地址无效');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GuideError('BAD_REQUEST', '模型服务地址只支持 http/https');
  }
  if (parsed.username || parsed.password) throw new GuideError('BAD_REQUEST', '模型服务地址不能包含账号密码');
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

function validateModel(value: unknown, fallback: string | null): string {
  const model = trimmedString(value) ?? fallback;
  if (!model) throw new GuideError('BAD_REQUEST', '模型名称不能为空');
  if (model.length > MAX_MODEL_LENGTH) throw new GuideError('BAD_REQUEST', '模型名称过长');
  return model;
}

function validateApiKey(value: unknown): string | null {
  const key = trimmedString(value);
  if (!key) return null;
  if (key.length > MAX_KEY_LENGTH) throw new GuideError('BAD_REQUEST', 'API Key 过长');
  if (/[\r\n\u0000]/.test(key)) throw new GuideError('BAD_REQUEST', 'API Key 格式不正确');
  if (key.length < 8) throw new GuideError('BAD_REQUEST', 'API Key 格式不正确');
  return key;
}

function validateTimeout(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (
    typeof parsed !== 'number' ||
    !Number.isInteger(parsed) ||
    parsed < MIN_TIMEOUT_MS ||
    parsed > MAX_TIMEOUT_MS
  ) {
    throw new GuideError('BAD_REQUEST', `timeoutMs 需在 ${MIN_TIMEOUT_MS}–${MAX_TIMEOUT_MS} 之间`);
  }
  return parsed;
}

/**
 * 模型配置：保存到网关本地 config.json（权限 0600），并热切换到新的 LlmClient。
 * 任何返回值/错误信息都不包含 API Key；App 只拿到已配置状态。
 */
export class ModelConfigService {
  private readonly file: string;

  constructor(
    private readonly deps: {
      config: GuideConfig;
      llmRuntime: LlmRuntime;
      fetchImpl?: typeof fetch;
      createClient?: (config: GuideLlmConfig) => LlmClient;
    },
  ) {
    this.file = deps.config.configFilePath ?? path.join(deps.config.dataDir, 'config.json');
  }

  configFilePath(): string {
    return this.file;
  }

  providers(): readonly (typeof MODEL_PROVIDERS)[number][] {
    return MODEL_PROVIDERS;
  }

  describe(): ModelConfigView {
    const llm = this.deps.config.llm;
    if (!llm) {
      return {
        configured: false,
        provider: null,
        providerName: null,
        baseUrl: null,
        model: null,
        timeoutMs: null,
        hasApiKey: false,
      };
    }
    const provider = llm.provider ?? providerIdForBaseUrl(llm.baseUrl) ?? 'custom';
    const preset = findProvider(provider);
    return {
      configured: true,
      provider,
      providerName: preset?.name ?? '自定义（OpenAI 兼容）',
      baseUrl: llm.baseUrl,
      model: llm.model,
      timeoutMs: llm.timeoutMs,
      hasApiKey: Boolean(llm.apiKey),
    };
  }

  async save(input: ModelConfigInput): Promise<ModelConfigView> {
    const body = asRecord(input);
    if (!body) throw new GuideError('BAD_REQUEST', '请求体必须是对象');
    const existing = this.deps.config.llm;
    const requestedProvider = trimmedString(body.provider);
    const providerId =
      requestedProvider ?? existing?.provider ?? providerIdForBaseUrl(existing?.baseUrl) ?? 'custom';
    const preset = findProvider(providerId);
    if (!preset) throw new GuideError('BAD_REQUEST', '不支持的模型供应商');

    // 已知供应商使用官方端点；自定义供应商必须显式给出端点。
    const baseUrl = preset.group === 'custom'
      ? normalizeModelBaseUrl(body.baseUrl)
      : preset.baseUrl;
    const fallbackModel = preset.defaultModel || existing?.model || null;
    const model = validateModel(body.model, fallbackModel);
    const timeoutMs = validateTimeout(body.timeoutMs, existing?.timeoutMs ?? 120_000);

    let apiKey = validateApiKey(body.apiKey);
    if (!apiKey) {
      // 仅当端点没有变化时复用已有 Key，避免把 A 供应商的 Key 发给 B 供应商。
      if (!existing || existing.baseUrl.replace(/\/+$/, '') !== baseUrl.replace(/\/+$/, '')) {
        throw new GuideError('BAD_REQUEST', '请填写 API Key');
      }
      apiKey = existing.apiKey;
    }

    const nextLlm: GuideLlmConfig = {
      baseUrl,
      apiKey,
      model,
      timeoutMs,
      provider: providerId,
    };
    await this.persist(nextLlm);
    const client = this.deps.createClient
      ? this.deps.createClient(nextLlm)
      : new OpenAiCompatibleClient(nextLlm, this.deps.fetchImpl);
    this.deps.llmRuntime.replace(client);
    this.deps.config.llm = nextLlm;
    this.deps.config.configFile = this.file;
    return this.describe();
  }

  private async persist(llm: GuideLlmConfig): Promise<void> {
    let root: Record<string, unknown> = {};
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const record = asRecord(parsed);
      if (!record) throw new Error('not object');
      root = record;
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
      if (!missing) {
        // 不把文件内容或解析片段写进错误信息，避免密钥进入日志。
        throw new GuideError('CONFIG', '网关模型配置文件无法读取或不是合法 JSON，未保存');
      }
    }
    root.llm = {
      provider: llm.provider,
      baseUrl: llm.baseUrl,
      apiKey: llm.apiKey,
      model: llm.model,
      timeoutMs: llm.timeoutMs,
    };
    const dir = path.dirname(this.file);
    await mkdir(dir, { recursive: true });
    const tmp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify(root, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await rename(tmp, this.file);
      await chmod(this.file, 0o600).catch(() => undefined);
    } catch (error) {
      throw new GuideError('CONFIG', '模型配置写入失败，请检查网关数据目录权限', { cause: error });
    }
  }
}
