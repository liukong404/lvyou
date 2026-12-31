import { LocalAgentError } from './errors';
import { findProvider, providerIdForBaseUrl } from './providers';
import type { KeyValueStorage } from './storage';
import { parseHttpUrl } from './url';

export interface LocalLlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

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
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
}

export const MODEL_CONFIG_STORAGE_KEY = 'lvyou.model-config.v1';

const MAX_KEY_LENGTH = 512;
const MAX_BASE_URL_LENGTH = 500;
const MAX_MODEL_LENGTH = 120;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 600_000;

function trimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** 只接受 http/https 的 OpenAI 兼容端点；去掉 query/hash 与尾斜杠。 */
export function normalizeModelBaseUrl(value: unknown): string {
  const raw = trimmedString(value);
  if (!raw) throw new LocalAgentError('BAD_REQUEST', '模型服务地址不能为空');
  if (raw.length > MAX_BASE_URL_LENGTH) {
    throw new LocalAgentError('BAD_REQUEST', '模型服务地址过长');
  }
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') {
    throw new LocalAgentError('BAD_REQUEST', '模型服务地址只支持 http/https');
  }
  const parsed = parseHttpUrl(raw);
  if (!parsed) {
    throw new LocalAgentError('BAD_REQUEST', '模型服务地址无效');
  }
  if (parsed.hasCredentials) {
    throw new LocalAgentError('BAD_REQUEST', '模型服务地址不能包含账号密码');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  const port = parsed.port ? `:${parsed.port}` : '';
  return `${parsed.protocol}://${parsed.hostname}${port}${pathname}`;
}

function validateModel(value: unknown, fallback: string | null): string {
  const model = trimmedString(value) ?? fallback;
  if (!model) throw new LocalAgentError('BAD_REQUEST', '模型名称不能为空');
  if (model.length > MAX_MODEL_LENGTH) {
    throw new LocalAgentError('BAD_REQUEST', '模型名称过长');
  }
  return model;
}

function validateApiKey(value: unknown): string | null {
  const key = trimmedString(value);
  if (!key) return null;
  if (key.length > MAX_KEY_LENGTH) {
    throw new LocalAgentError('BAD_REQUEST', 'API Key 过长');
  }
  if (/[\r\n\u0000]/.test(key)) {
    throw new LocalAgentError('BAD_REQUEST', 'API Key 格式不正确');
  }
  if (key.length < 8) {
    throw new LocalAgentError('BAD_REQUEST', 'API Key 格式不正确');
  }
  return key;
}

function validateTimeout(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (
    typeof parsed !== 'number' ||
    !Number.isInteger(parsed) ||
    parsed < MIN_TIMEOUT_MS ||
    parsed > MAX_TIMEOUT_MS
  ) {
    throw new LocalAgentError(
      'BAD_REQUEST',
      `timeoutMs 需在 ${MIN_TIMEOUT_MS}–${MAX_TIMEOUT_MS} 之间`,
    );
  }
  return parsed;
}

/**
 * App 本地模型配置。API Key 只写入设备应用私有存储，不写日志、不出现在返回值中。
 * 当前阶段尚未接入系统级加密存储；上线公开分发前需要升级安全存储。
 */
export class LocalModelConfigService {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly key: string = MODEL_CONFIG_STORAGE_KEY,
  ) {}

  private read(): LocalLlmConfig | null {
    const raw = this.storage.get(this.key);
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new LocalAgentError('CONFIG', '本地模型配置已损坏，请重新保存模型配置。');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new LocalAgentError('CONFIG', '本地模型配置无法识别，请重新保存模型配置。');
    }
    const record = parsed as Record<string, unknown>;
    const baseUrl = trimmedString(record.baseUrl);
    const apiKey = trimmedString(record.apiKey);
    const model = trimmedString(record.model);
    if (!baseUrl || !apiKey || !model) {
      throw new LocalAgentError('CONFIG', '本地模型配置不完整，请重新保存模型配置。');
    }
    const provider =
      trimmedString(record.provider) ?? providerIdForBaseUrl(baseUrl) ?? 'custom';
    const timeoutMs =
      typeof record.timeoutMs === 'number' && Number.isFinite(record.timeoutMs)
        ? record.timeoutMs
        : 120_000;
    return { provider, baseUrl, apiKey, model, timeoutMs };
  }

  /** 仅在运行时内部使用；调用方不得把返回对象写入日志或事件。 */
  getConfig(): LocalLlmConfig | null {
    return this.read();
  }

  describe(): ModelConfigView {
    const config = this.read();
    if (!config) {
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
    const provider = config.provider ?? providerIdForBaseUrl(config.baseUrl) ?? 'custom';
    const preset = findProvider(provider);
    return {
      configured: true,
      provider,
      providerName: preset?.name ?? '自定义（OpenAI 兼容）',
      baseUrl: config.baseUrl,
      model: config.model,
      timeoutMs: config.timeoutMs,
      hasApiKey: true,
    };
  }

  save(input: ModelConfigInput): ModelConfigView {
    if (typeof input !== 'object' || input === null) {
      throw new LocalAgentError('BAD_REQUEST', '模型配置格式不正确');
    }
    const existing = this.read();
    const providerId =
      trimmedString(input.provider) ??
      existing?.provider ??
      providerIdForBaseUrl(existing?.baseUrl) ??
      'custom';
    const preset = findProvider(providerId);
    if (!preset) throw new LocalAgentError('BAD_REQUEST', '不支持的模型供应商');

    const baseUrl =
      preset.group === 'custom'
        ? normalizeModelBaseUrl(input.baseUrl)
        : preset.baseUrl;
    const model = validateModel(input.model, preset.defaultModel || existing?.model || null);
    const timeoutMs = validateTimeout(input.timeoutMs, existing?.timeoutMs ?? 120_000);

    let apiKey = validateApiKey(input.apiKey);
    if (!apiKey) {
      const sameEndpoint =
        existing &&
        existing.baseUrl.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, '');
      if (!sameEndpoint) {
        throw new LocalAgentError('BAD_REQUEST', '请填写 API Key');
      }
      apiKey = existing?.apiKey ?? null;
    }
    if (!apiKey) throw new LocalAgentError('BAD_REQUEST', '请填写 API Key');

    const next: LocalLlmConfig = {
      provider: providerId,
      baseUrl,
      apiKey,
      model,
      timeoutMs,
    };
    this.storage.set(this.key, JSON.stringify(next));
    return this.describe();
  }
}
