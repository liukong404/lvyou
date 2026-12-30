import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import type { GuideConfig, GuideLlmConfig } from './types.js';

function positiveInt(value: string | undefined, fallback: number, name: string, max?: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} 必须是正整数`);
  }
  if (max !== undefined && parsed > max) {
    throw new Error(`${name} 不能超过 ${max}`);
  }
  return parsed;
}

function text(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function defaultLibraryDir(): string | null {
  const candidate = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../research/xhs-notes');
  return existsSync(candidate) ? candidate : null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GuideConfig {
  const host = text(env.XHS_GUIDE_HOST) ?? '127.0.0.1';
  const port = positiveInt(env.XHS_GUIDE_PORT, 38_765, 'XHS_GUIDE_PORT', 65_535);
  const dataDir = path.resolve(text(env.XHS_GUIDE_DATA_DIR) ?? path.join(os.homedir(), '.lvyou', 'xhs-guide'));
  const libraryEnv = text(env.XHS_LIBRARY_DIR);
  const libraryDir = libraryEnv ? path.resolve(libraryEnv) : defaultLibraryDir();
  const baseUrl = text(env.XHS_LLM_BASE_URL)?.replace(/\/+$/, '') ?? null;
  const apiKey = text(env.XHS_LLM_API_KEY);
  const model = text(env.XHS_LLM_MODEL);
  const llm: GuideLlmConfig | null =
    baseUrl && apiKey && model
      ? { baseUrl, apiKey, model, timeoutMs: positiveInt(env.XHS_LLM_TIMEOUT_MS, 120_000, 'XHS_LLM_TIMEOUT_MS') }
      : null;

  return {
    host,
    port,
    dataDir,
    libraryDir,
    token: text(env.XHS_GUIDE_TOKEN),
    envCookie: text(env.XHS_COOKIE),
    llm,
    amapKey: text(env.XHS_AMAP_KEY),
    allowedOrigins: (text(env.XHS_GUIDE_ALLOWED_ORIGINS) ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    requestTimeoutMs: positiveInt(env.XHS_REQUEST_TIMEOUT_MS, 15_000, 'XHS_REQUEST_TIMEOUT_MS'),
    minRequestIntervalMs: positiveInt(env.XHS_MIN_INTERVAL_MS, 1_200, 'XHS_MIN_INTERVAL_MS'),
    cacheTtlMs: positiveInt(env.XHS_CACHE_TTL_MS, 180_000, 'XHS_CACHE_TTL_MS'),
    imageProxyTtlMs: positiveInt(env.XHS_IMAGE_TTL_MS, 600_000, 'XHS_IMAGE_TTL_MS'),
  };
}

export function configSummary(config: GuideConfig): Record<string, unknown> {
  return {
    host: config.host,
    port: config.port,
    dataDir: config.dataDir,
    llmConfigured: Boolean(config.llm),
    llmModel: config.llm?.model ?? null,
    amapConfigured: Boolean(config.amapKey),
    cookieFromEnv: Boolean(config.envCookie),
    gatewayTokenFromEnv: Boolean(config.token),
  };
}
