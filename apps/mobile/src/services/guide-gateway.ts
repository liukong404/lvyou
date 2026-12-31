import type { TripPack, ValidationIssue } from '@lvyou/core';

/** 本机只保存攻略服务地址与访问令牌；Cookie 永远不写入本地存储。 */
export const GUIDE_CONFIG_STORAGE_KEY = 'lvyou.guide.gateway.v1';
export const USER_ID_STORAGE_KEY = 'lvyou.user.id.v1';
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

let fallbackUserId = '';

/**
 * 安装级用户标识：只用于网关按用户隔离小红书登录态与数据，
 * 不包含任何手机硬件信息，也不是小红书账号或密钥。
 */
export function getOrCreateUserId(): string {
  try {
    const stored = uni.getStorageSync(USER_ID_STORAGE_KEY) as unknown;
    if (typeof stored === 'string' && USER_ID_PATTERN.test(stored)) return stored;
  } catch (error) {
    console.warn('[lvyou] 读取用户标识失败', error);
  }
  if (!fallbackUserId) {
    fallbackUserId = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
  try {
    uni.setStorageSync(USER_ID_STORAGE_KEY, fallbackUserId);
  } catch (error) {
    console.warn('[lvyou] 保存用户标识失败', error);
  }
  return fallbackUserId;
}

export const GUIDE_REQUEST_TIMEOUTS = {
  health: 8_000,
  session: 15_000,
  search: 25_000,
  resolve: 25_000,
  build: 240_000,
  library: 25_000,
  asset: 30_000,
  graphChat: 90_000,
  graphJob: 15_000,
  graphSnapshot: 30_000,
} as const;

export type GuideSort = 'general' | 'latest' | 'popular';

export interface GuideGatewayConfig {
  endpoint: string;
  token: string;
}

export interface GuideSession {
  configured: boolean;
  hasA1: boolean;
  hasWebSession: boolean;
  /** 环境变量、网关数据文件或未配置；保留字符串以兼容网关后续新增来源。 */
  source: string;
  updatedAt: string | null;
}

export interface GuideHealth {
  ok: boolean;
  version: string;
  session: GuideSession;
  llmConfigured: boolean;
  llmModel: string | null;
  llmProvider: string | null;
  amapConfigured: boolean;
  graphConfigured: boolean;
  graphReady: boolean;
}

export interface GuideAuthor {
  id: string | null;
  name: string;
  avatar: string | null;
}

export interface GuideStats {
  liked: number;
  collected: number;
  commented: number;
  shared: number;
}

export interface GuideNote {
  noteId: string;
  title: string;
  desc: string;
  author: GuideAuthor;
  stats: GuideStats;
  cover: string | null;
  images: string[];
  tags: string[];
  publishedAt: string | null;
  noteType: string;
  xsecToken: string;
  xsecSource: string;
  url: string;
  source: string;
  /** 由网关代理的封面地址；后端保证存在该字段，无封面时为 null。 */
  coverProxy: string | null;
}

export interface GuideSearchInput {
  keyword: string;
  sort: GuideSort;
  page?: number;
  pageSize?: number;
}

export interface GuideSearchResult {
  keyword: string;
  sort: GuideSort;
  page: number;
  pageSize: number;
  hasMore: boolean;
  notes: GuideNote[];
}

export interface GuideResolvedLink {
  noteId: string;
  xsecToken: string;
  xsecSource: string;
  url: string;
}

export type GuideBuildNoteRef =
  | { url: string }
  | { noteId: string; xsecToken?: string; xsecSource?: string }
  | { noteId: string; library: true; batchId: string };

export interface GuideBuildRequest {
  cityAdminCode?: string;
  cityName?: string;
  startDate?: string;
  endDate?: string;
  title?: string;
  preference?: string;
  notes: GuideBuildNoteRef[];
  includeImages?: boolean;
}

export interface GuideBuildAsset {
  path: string;
  url: string;
}

export interface GuideBuildResult {
  draftId: string;
  mode: 'ai' | 'material';
  pack: TripPack;
  issues: ValidationIssue[];
  warnings: string[];
  imagePaths: string[];
  assets: GuideBuildAsset[];
}

export interface GuideAgentSelectedNote {
  noteId: string;
  title: string;
  author: string;
  stats: GuideStats;
  url: string;
}

export interface GuideAutoPlanRequest {
  cityAdminCode?: string;
  cityName?: string;
  startDate?: string;
  endDate?: string;
  title?: string;
  instruction?: string;
  includeImages?: boolean;
}

export interface GuideAutoPlanResult extends GuideBuildResult {
  queries: string[];
  candidatesScanned: number;
  selectedNotes: GuideAgentSelectedNote[];
}

export interface GuideRevisionRequest {
  pack: TripPack;
  instruction: string;
}

export interface GuideRevisionResult {
  pack: TripPack;
  issues: ValidationIssue[];
  warnings: string[];
}

export interface GuideLibraryNote {
  batchId: string;
  noteId: string;
  title: string;
  author: string;
  category: string[];
  tags: string[];
  stats: GuideStats;
  publishedAt: string | null;
  url: string;
  origin: 'formal' | 'manual';
  summary: string | null;
}

export interface GuideLibraryBatch {
  batchId: string;
  city: { name: string; adminCode: string } | null;
  collectedAt: string | null;
  counts: { total: number; route: number; spot: number; food: number; planning: number };
  notes: GuideLibraryNote[];
}

export interface GuideLibraryCatalog {
  batches: GuideLibraryBatch[];
  totalNotes: number;
  warnings: string[];
}

export interface GuideLibraryImportResult {
  batchId: string;
  noteId: string;
  title: string;
  origin: 'formal' | 'manual';
  status: 'added' | 'already-formal' | 'already-manual' | 'restored';
  rawFile: string;
}

export interface GuideLibraryHideResult {
  batchId: string;
  noteId: string;
  hidden: boolean;
  origin: 'formal' | 'manual';
}

export interface GuideRequestOptions {
  timeoutMs?: number;
}

export interface GuideAssetData {
  bytes: Uint8Array;
  contentType: string;
}

export type GuideGatewayErrorOptions = {
  retryable?: boolean;
  status?: number | null;
};

export class GuideGatewayError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(code: string, message: string, options: GuideGatewayErrorOptions = {}) {
    super(message);
    this.name = 'GuideGatewayError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.status = options.status ?? null;
  }
}

export function isGuideGatewayError(value: unknown): value is GuideGatewayError {
  return value instanceof GuideGatewayError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidResponse(detail: string): GuideGatewayError {
  return new GuideGatewayError(
    'INVALID_RESPONSE',
    `攻略服务返回的${detail}无法识别。请确认服务地址指向 lvyou 攻略服务，并检查网关版本是否匹配。`,
  );
}

/**
 * 规范化用户填写的攻略服务地址：补全 http://、移除末尾斜杠与查询串。
 * 无法识别时返回空字符串，由调用方展示可读错误。
 */
export function normalizeGuideEndpoint(input: string): string {
  let value = input.trim();
  if (!value) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
  // 不用 `new URL()`：uni-app App 端的 service 层跑在独立 JS 引擎里，旧版基座没有
  // 浏览器全局 URL，构造器会直接抛错并被误判成“地址无效”。这里按 URL 语法手工解析。
  const match = /^(https?):\/\/([^/?#\s]+)([^?#\s]*)/i.exec(value);
  if (!match) return '';
  const scheme = (match[1] ?? '').toLowerCase();
  const authority = match[2] ?? '';
  if (!/^(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?$/.test(authority)) return '';
  const portMatch = /:(\d{1,5})$/.exec(authority);
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
  }
  const pathPart = (match[3] ?? '').replace(/\/+$/, '');
  return `${scheme}://${authority}${pathPart}`;
}

/** 把网关返回的封面/素材相对地址解析为可请求地址；绝对地址原样保留。 */
export function resolveGuideResourceUrl(endpoint: string, resource: string): string {
  const value = (resource ?? '').trim();
  if (!value) return '';
  if (/^(?:data:|blob:|https?:)/i.test(value)) return value;
  const base = normalizeGuideEndpoint(endpoint);
  if (!base) return value;
  if (value.startsWith('//')) {
    const scheme = base.slice(0, base.indexOf(':'));
    return `${scheme}:${value}`;
  }
  const originStart = base.indexOf('://') + 3;
  const pathStart = base.indexOf('/', originStart);
  const origin = pathStart === -1 ? base : base.slice(0, pathStart);
  if (value.startsWith('/')) return `${origin}${value}`;
  if (value.startsWith('?')) return `${base}${value}`;
  return `${base}/${value}`;
}

/**
 * 普通用户不需要、也无法在界面里配置服务地址与访问凭证：发布版在构建时注入
 * VITE_LVYOU_GATEWAY_ENDPOINT / VITE_LVYOU_GATEWAY_TOKEN，App 启动后自动连接。
 * 未注入时默认指向本机联调网关（10.0.2.2 仅供 Android 模拟器访问宿主机）。
 * 设备上保存的手动配置只在开发者模式下用于本地联调，优先级高于内置值。
 */
const BUILTIN_GUIDE_ENDPOINT = 'http://10.0.2.2:38765';
const BUILTIN_DEV_TOKEN = 'walkthrough-token-2026';

export const DEFAULT_GUIDE_ENDPOINT =
  normalizeGuideEndpoint(String(import.meta.env.VITE_LVYOU_GATEWAY_ENDPOINT ?? '').trim()) ||
  BUILTIN_GUIDE_ENDPOINT;

export function defaultGuideConfig(): GuideGatewayConfig {
  return {
    endpoint: DEFAULT_GUIDE_ENDPOINT,
    token: String(import.meta.env.VITE_LVYOU_GATEWAY_TOKEN ?? BUILTIN_DEV_TOKEN).trim(),
  };
}

export function loadGuideConfig(): GuideGatewayConfig {
  let raw: unknown;
  try {
    raw = uni.getStorageSync(GUIDE_CONFIG_STORAGE_KEY) as unknown;
  } catch (error) {
    console.warn('[lvyou] 读取攻略服务配置失败，使用默认地址', error);
    return defaultGuideConfig();
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (isRecord(parsed)) {
    const endpointRaw = typeof parsed.endpoint === 'string' ? parsed.endpoint.trim() : '';
    const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
    const normalized = normalizeGuideEndpoint(endpointRaw);
    return {
      endpoint: normalized || endpointRaw || DEFAULT_GUIDE_ENDPOINT,
      token,
    };
  }
  return defaultGuideConfig();
}

/** 只写入 endpoint 与 token；保存成功后返回规范化配置。 */
export function saveGuideConfig(input: GuideGatewayConfig): GuideGatewayConfig {
  const endpoint = normalizeGuideEndpoint(input.endpoint);
  if (!endpoint) {
    throw new GuideGatewayError(
      'INVALID_ENDPOINT',
      '旅行服务地址无效，请更新 App 后重试。',
    );
  }
  const config: GuideGatewayConfig = { endpoint, token: input.token.trim() };
  try {
    uni.setStorageSync(GUIDE_CONFIG_STORAGE_KEY, config);
  } catch (error) {
    console.warn('[lvyou] 保存攻略服务配置失败', error);
    throw new GuideGatewayError('STORAGE_FAILED', '无法保存连接配置，请检查本机存储空间后重试。');
  }
  return config;
}

function parseSession(value: unknown): GuideSession {
  if (
    !isRecord(value) ||
    typeof value.configured !== 'boolean' ||
    typeof value.hasA1 !== 'boolean' ||
    typeof value.hasWebSession !== 'boolean'
  ) {
    throw invalidResponse('登录态');
  }
  return {
    configured: value.configured,
    hasA1: value.hasA1,
    hasWebSession: value.hasWebSession,
    source: typeof value.source === 'string' ? value.source : 'none',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
  };
}

function readSessionEnvelope(data: unknown): GuideSession {
  if (!isRecord(data) || !('session' in data)) throw invalidResponse('登录态');
  return parseSession(data.session);
}

function toHttpError(status: number, parsed: unknown): GuideGatewayError {
  const envelope = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null;
  const code =
    envelope && typeof envelope.code === 'string' && envelope.code.trim().length > 0
      ? envelope.code.trim()
      : `HTTP_${status}`;
  const serverMessage = envelope && typeof envelope.message === 'string' ? envelope.message.trim() : '';
  const serverRetryable =
    envelope && typeof envelope.retryable === 'boolean' ? envelope.retryable : undefined;
  const retryable = serverRetryable ?? (status >= 500 || status === 429 || status === 408);
  let message: string;
  if (serverMessage) {
    message = status >= 500 ? `攻略服务暂时不可用：${serverMessage}` : serverMessage;
  } else if (status === 401 || status === 403) {
    message = '旅行服务鉴权失败，请稍后重试或更新 App。';
  } else if (status === 404) {
    message = '攻略服务没有这个接口（HTTP 404）。请确认服务地址正确，并将网关更新到支持该功能的版本。';
  } else if (status === 429) {
    message = '请求过于频繁，请稍后再试。';
  } else if (status >= 500) {
    message = `攻略服务暂时不可用（HTTP ${status}），请稍后重试。`;
  } else {
    message = `攻略服务返回错误（HTTP ${status}），请稍后重试。`;
  }
  return new GuideGatewayError(code, message, { retryable, status });
}

export interface GuideJsonRequest extends GuideRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  timeoutMs: number;
}

export async function requestGuideJson<T>(
  config: GuideGatewayConfig,
  path: string,
  options: GuideJsonRequest,
): Promise<T> {
  const endpoint = normalizeGuideEndpoint(config.endpoint);
  if (!endpoint) {
    throw new GuideGatewayError(
      'INVALID_ENDPOINT',
      '旅行服务地址无效，请更新 App 后重试。',
    );
  }
  const target = `${endpoint}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Lvyou-User': getOrCreateUserId(),
  };
  const token = config.token.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const timeoutError = () =>
    new GuideGatewayError('TIMEOUT', '攻略服务响应超时，请稍后重试。', { retryable: true });
  const fetchImpl =
    typeof fetch === 'function' && typeof AbortController === 'function' ? fetch : null;

  if (!fetchImpl) {
    // App 端的 service 层没有浏览器 fetch / AbortController，改用 uni.request；
    // H5 与桌面浏览器仍走下面的 fetch 分支。
    if (typeof uni === 'undefined' || typeof uni.request !== 'function') {
      throw new GuideGatewayError('FETCH_UNAVAILABLE', '当前环境不支持网络请求，无法连接攻略服务。');
    }
    let result: { statusCode: number; data: unknown };
    try {
      result = await new Promise<{ statusCode: number; data: unknown }>((resolve, reject) => {
        uni.request({
          url: target,
          method: options.method ?? 'GET',
          header: headers,
          ...(body !== undefined ? { data: body } : {}),
          timeout: options.timeoutMs,
          success: (response) => resolve({ statusCode: response.statusCode, data: response.data }),
          fail: (error) => reject(error),
        });
      });
    } catch (error) {
      const message = String((error as { errMsg?: unknown } | null)?.errMsg ?? '');
      if (/timeout/i.test(message)) throw timeoutError();
      throw new GuideGatewayError(
        'NETWORK',
        '无法连接旅行服务，请检查网络后重试。',
        { retryable: true },
      );
    }
    let parsed: unknown = null;
    let jsonOk = false;
    if (typeof result.data === 'string') {
      if (result.data.trim().length > 0) {
        try {
          parsed = JSON.parse(result.data) as unknown;
          jsonOk = true;
        } catch {
          jsonOk = false;
        }
      }
    } else if (result.data !== undefined && result.data !== null) {
      parsed = result.data;
      jsonOk = true;
    }
    if (result.statusCode < 200 || result.statusCode >= 300) {
      throw toHttpError(result.statusCode, parsed);
    }
    if (!jsonOk || !isRecord(parsed)) {
      throw new GuideGatewayError(
        'INVALID_RESPONSE',
        '攻略服务返回的内容无法识别。请确认服务地址指向 lvyou 攻略服务，并检查网关版本是否匹配。',
      );
    }
    return parsed as T;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(target, {
        method: options.method ?? 'GET',
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut || controller.signal.aborted) throw timeoutError();
      throw new GuideGatewayError(
        'NETWORK',
        '无法连接旅行服务，请检查网络后重试。',
        { retryable: true },
      );
    }

    let text = '';
    try {
      text = await response.text();
    } catch (error) {
      if (timedOut || controller.signal.aborted) throw timeoutError();
      throw new GuideGatewayError('NETWORK', '读取攻略服务响应失败，请稍后重试。', {
        retryable: true,
      });
    }

    let parsed: unknown = null;
    let jsonOk = false;
    if (text.trim().length > 0) {
      try {
        parsed = JSON.parse(text) as unknown;
        jsonOk = true;
      } catch {
        jsonOk = false;
      }
    }

    if (!response.ok) throw toHttpError(response.status, parsed);
    if (!jsonOk || !isRecord(parsed)) {
      throw new GuideGatewayError(
        'INVALID_RESPONSE',
        '攻略服务返回的内容无法识别。请确认服务地址指向 lvyou 攻略服务，并检查网关版本是否匹配。',
      );
    }
    return parsed as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getGuideHealth(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideHealth> {
  const data = await requestGuideJson<unknown>(config, '/v1/health', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.health,
  });
  if (!isRecord(data) || typeof data.ok !== 'boolean') throw invalidResponse('服务状态');
  return {
    ok: data.ok,
    version: typeof data.version === 'string' ? data.version : '',
    session: parseSession(data.session),
    llmConfigured: data.llmConfigured === true,
    llmModel: typeof data.llmModel === 'string' && data.llmModel ? data.llmModel : null,
    llmProvider: typeof data.llmProvider === 'string' && data.llmProvider ? data.llmProvider : null,
    amapConfigured: data.amapConfigured === true,
    graphConfigured: data.graphConfigured === true,
    graphReady: data.graphReady === true,
  };
}

export async function getGuideSession(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const data = await requestGuideJson<unknown>(config, '/v1/session', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

/** 当前用户自己的小红书登录态（只返回是否登录，不回显 Cookie）。 */
export async function getXhsSession(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const data = await requestGuideJson<unknown>(config, '/v1/xhs/session', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

/** 把 Android WebView 中用户自己登录得到的小红书 Cookie 提交给网关加密保存。 */
export async function saveXhsSessionCookie(
  config: GuideGatewayConfig,
  cookie: string,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const text = cookie.trim();
  if (!text) throw new GuideGatewayError('BAD_REQUEST', '没有读取到小红书登录态。');
  const data = await requestGuideJson<unknown>(config, '/v1/xhs/session', {
    method: 'POST',
    body: { cookie: text, verify: true },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

export async function clearXhsSession(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const data = await requestGuideJson<unknown>(config, '/v1/xhs/session', {
    method: 'DELETE',
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

export async function setGuideSessionCookie(
  config: GuideGatewayConfig,
  cookie: string,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const text = cookie.trim();
  if (!text) throw new GuideGatewayError('BAD_REQUEST', '请先填写 Cookie。');
  const data = await requestGuideJson<unknown>(config, '/v1/session', {
    method: 'POST',
    body: { cookie: text },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

export async function clearGuideSession(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const data = await requestGuideJson<unknown>(config, '/v1/session', {
    method: 'DELETE',
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  return readSessionEnvelope(data);
}

export async function verifyGuideSession(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideSession> {
  const data = await requestGuideJson<unknown>(config, '/v1/session/verify', {
    method: 'POST',
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || data.ok !== true) {
    throw new GuideGatewayError('VERIFY_FAILED', '登录态校验未通过，请重新填写 Cookie 后再试。');
  }
  return readSessionEnvelope(data);
}

export async function searchGuideNotes(
  config: GuideGatewayConfig,
  input: GuideSearchInput,
  options: GuideRequestOptions = {},
): Promise<GuideSearchResult> {
  const keyword = input.keyword.trim();
  if (!keyword) throw new GuideGatewayError('BAD_REQUEST', '请输入搜索关键词。');
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const data = await requestGuideJson<unknown>(config, '/v1/search', {
    method: 'POST',
    body: { keyword, sort: input.sort, page, pageSize },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.search,
  });
  if (!isRecord(data) || !Array.isArray(data.notes)) throw invalidResponse('搜索结果');
  const sort: GuideSort =
    data.sort === 'general' || data.sort === 'latest' || data.sort === 'popular'
      ? data.sort
      : input.sort;
  return {
    keyword: typeof data.keyword === 'string' ? data.keyword : keyword,
    sort,
    page: typeof data.page === 'number' ? data.page : page,
    pageSize: typeof data.pageSize === 'number' ? data.pageSize : pageSize,
    hasMore: data.hasMore === true,
    notes: data.notes as GuideNote[],
  };
}

export async function resolveGuideNote(
  config: GuideGatewayConfig,
  url: string,
  options: GuideRequestOptions = {},
): Promise<GuideResolvedLink> {
  const input = url.trim();
  if (!input) throw new GuideGatewayError('BAD_REQUEST', '请粘贴小红书分享文案或链接。');
  const data = await requestGuideJson<unknown>(config, '/v1/notes/resolve', {
    method: 'POST',
    body: { url: input },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.resolve,
  });
  if (!isRecord(data) || typeof data.noteId !== 'string' || !data.noteId) {
    throw invalidResponse('链接解析结果');
  }
  return {
    noteId: data.noteId,
    xsecToken: typeof data.xsecToken === 'string' ? data.xsecToken : '',
    xsecSource: typeof data.xsecSource === 'string' ? data.xsecSource : '',
    url: typeof data.url === 'string' && data.url ? data.url : input,
  };
}

function parseBuildResult(data: unknown): GuideBuildResult {
  if (!isRecord(data) || !isRecord(data.pack) || (data.mode !== 'ai' && data.mode !== 'material')) {
    throw invalidResponse('攻略草稿');
  }
  const packRecord = data.pack;
  if (
    !isRecord(packRecord.trip) ||
    !isRecord(packRecord.city) ||
    !Array.isArray(packRecord.pois) ||
    !Array.isArray(packRecord.days) ||
    !Array.isArray(packRecord.foods) ||
    !Array.isArray(packRecord.guide) ||
    !Array.isArray(packRecord.sources)
  ) {
    throw invalidResponse('攻略草稿');
  }
  const pack = packRecord as unknown as TripPack;
  const tripId = typeof packRecord.trip.id === 'string' ? packRecord.trip.id : '';
  return {
    draftId: typeof data.draftId === 'string' && data.draftId ? data.draftId : tripId,
    mode: data.mode,
    pack,
    issues: Array.isArray(data.issues) ? (data.issues as ValidationIssue[]) : [],
    warnings: Array.isArray(data.warnings)
      ? data.warnings.filter((item): item is string => typeof item === 'string')
      : [],
    imagePaths: Array.isArray(data.imagePaths)
      ? data.imagePaths.filter((item): item is string => typeof item === 'string')
      : [],
    assets: Array.isArray(data.assets)
      ? data.assets.flatMap((asset) => {
          if (
            isRecord(asset) &&
            typeof asset.path === 'string' &&
            asset.path &&
            typeof asset.url === 'string' &&
            asset.url
          ) {
            return [{ path: asset.path, url: asset.url }];
          }
          return [];
        })
      : [],
  };
}

export async function buildGuidePack(
  config: GuideGatewayConfig,
  input: GuideBuildRequest,
  options: GuideRequestOptions = {},
): Promise<GuideBuildResult> {
  if (!Array.isArray(input.notes) || input.notes.length === 0) {
    throw new GuideGatewayError('BAD_REQUEST', '请至少选择一篇搜索笔记或一条已校验链接。');
  }
  const data = await requestGuideJson<unknown>(config, '/v1/packs/build', {
    method: 'POST',
    body: input,
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.build,
  });
  return parseBuildResult(data);
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parseGuideLibraryNote(value: unknown): GuideLibraryNote | null {
  if (!isRecord(value) || typeof value.noteId !== 'string' || typeof value.title !== 'string') return null;
  if (typeof value.batchId !== 'string' || !value.batchId) return null;
  const stats = isRecord(value.stats) ? value.stats : {};
  return {
    batchId: value.batchId,
    noteId: value.noteId,
    title: value.title,
    author: typeof value.author === 'string' ? value.author : '',
    category: Array.isArray(value.category)
      ? value.category.filter((item): item is string => typeof item === 'string')
      : [],
    tags: Array.isArray(value.tags) ? value.tags.filter((item): item is string => typeof item === 'string') : [],
    stats: {
      liked: numberOrZero(stats.liked),
      collected: numberOrZero(stats.collected),
      commented: numberOrZero(stats.commented),
      shared: numberOrZero(stats.shared),
    },
    publishedAt: typeof value.publishedAt === 'string' ? value.publishedAt : null,
    url: typeof value.url === 'string' ? value.url : '',
    origin: value.origin === 'manual' ? 'manual' : 'formal',
    summary: typeof value.summary === 'string' ? value.summary : null,
  };
}

/** 读取网关本地素材库（正式素材 + 手动收藏，已过滤下架项）。 */
export async function getGuideLibrary(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<GuideLibraryCatalog> {
  const data = await requestGuideJson<unknown>(config, '/v1/library', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.library,
  });
  if (!isRecord(data) || !Array.isArray(data.batches)) throw invalidResponse('本地素材库');
  const batches: GuideLibraryBatch[] = data.batches.flatMap((batch) => {
    if (!isRecord(batch) || typeof batch.batchId !== 'string') return [];
    const counts = isRecord(batch.counts) ? batch.counts : {};
    const city =
      isRecord(batch.city) && typeof batch.city.name === 'string' && typeof batch.city.adminCode === 'string'
        ? { name: batch.city.name, adminCode: batch.city.adminCode }
        : null;
    return [
      {
        batchId: batch.batchId,
        city,
        collectedAt: typeof batch.collectedAt === 'string' ? batch.collectedAt : null,
        counts: {
          total: numberOrZero(counts.total),
          route: numberOrZero(counts.route),
          spot: numberOrZero(counts.spot),
          food: numberOrZero(counts.food),
          planning: numberOrZero(counts.planning),
        },
        notes: Array.isArray(batch.notes)
          ? batch.notes.flatMap((note) => {
              const parsed = parseGuideLibraryNote(note);
              return parsed ? [parsed] : [];
            })
          : [],
      },
    ];
  });
  return {
    batches,
    totalNotes:
      typeof data.totalNotes === 'number' ? data.totalNotes : batches.reduce((total, batch) => total + batch.notes.length, 0),
    warnings: Array.isArray(data.warnings)
      ? data.warnings.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

/** 把一条小红书分享链接加入网关本地素材库；按 noteId 去重，原始数据不会覆盖。 */
export async function importGuideLibraryLink(
  config: GuideGatewayConfig,
  input: { url: string; category?: string; batchId?: string },
  options: GuideRequestOptions = {},
): Promise<GuideLibraryImportResult> {
  const url = input.url.trim();
  if (!url) throw new GuideGatewayError('BAD_REQUEST', '请粘贴小红书分享文案或链接。');
  const data = await requestGuideJson<unknown>(config, '/v1/library/import', {
    method: 'POST',
    body: {
      url,
      ...(input.category ? { category: input.category } : {}),
      ...(input.batchId ? { batchId: input.batchId } : {}),
    },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.library,
  });
  const result = isRecord(data) && isRecord(data.result) ? data.result : null;
  if (
    !result ||
    typeof result.batchId !== 'string' ||
    typeof result.noteId !== 'string' ||
    typeof result.title !== 'string' ||
    (result.status !== 'added' &&
      result.status !== 'already-formal' &&
      result.status !== 'already-manual' &&
      result.status !== 'restored')
  ) {
    throw invalidResponse('素材库导入结果');
  }
  return {
    batchId: result.batchId,
    noteId: result.noteId,
    title: result.title,
    origin: result.origin === 'formal' ? 'formal' : 'manual',
    status: result.status,
    rawFile: typeof result.rawFile === 'string' ? result.rawFile : '',
  };
}

/** 下架/恢复素材库条目：只隐藏列表，不删除原文、正式笔记或原始抓取。 */
export async function setGuideLibraryHidden(
  config: GuideGatewayConfig,
  input: { batchId: string; noteId: string; hidden: boolean; reason?: string },
  options: GuideRequestOptions = {},
): Promise<GuideLibraryHideResult> {
  const data = await requestGuideJson<unknown>(config, '/v1/library/hide', {
    method: 'POST',
    body: {
      batchId: input.batchId,
      noteId: input.noteId,
      hidden: input.hidden,
      ...(input.reason ? { reason: input.reason } : {}),
    },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.library,
  });
  const result = isRecord(data) && isRecord(data.result) ? data.result : null;
  if (
    !result ||
    typeof result.batchId !== 'string' ||
    typeof result.noteId !== 'string' ||
    typeof result.hidden !== 'boolean'
  ) {
    throw invalidResponse('素材库下架结果');
  }
  return {
    batchId: result.batchId,
    noteId: result.noteId,
    hidden: result.hidden,
    origin: result.origin === 'manual' ? 'manual' : 'formal',
  };
}

function parseSelectedNote(value: unknown): GuideAgentSelectedNote | null {
  if (!isRecord(value) || typeof value.noteId !== 'string' || !value.noteId) return null;
  let author = '';
  if (typeof value.author === 'string') author = value.author;
  else if (isRecord(value.author) && typeof value.author.name === 'string') author = value.author.name;
  const statsRecord = isRecord(value.stats) ? value.stats : {};
  const count = (input: unknown): number =>
    typeof input === 'number' && Number.isFinite(input) ? input : 0;
  return {
    noteId: value.noteId,
    title: typeof value.title === 'string' ? value.title : '',
    author,
    stats: {
      liked: count(statsRecord.liked),
      collected: count(statsRecord.collected),
      commented: count(statsRecord.commented),
      shared: count(statsRecord.shared),
    },
    url: typeof value.url === 'string' ? value.url : '',
  };
}

/**
 * AI 自动做攻略：用户只提供城市、日期与一句指令，由网关检索小红书并挑选笔记。
 * 手工选笔记的 /v1/packs/build 流程保持独立。
 */
export async function autoPlanGuide(
  config: GuideGatewayConfig,
  input: GuideAutoPlanRequest,
  options: GuideRequestOptions = {},
): Promise<GuideAutoPlanResult> {
  const data = await requestGuideJson<unknown>(config, '/v1/agent/plan', {
    method: 'POST',
    body: input,
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.build,
  });
  const base = parseBuildResult(data);
  const record = data as Record<string, unknown>;
  return {
    ...base,
    queries: Array.isArray(record.queries)
      ? record.queries.filter((query): query is string => typeof query === 'string')
      : [],
    candidatesScanned:
      typeof record.candidatesScanned === 'number' && Number.isFinite(record.candidatesScanned)
        ? record.candidatesScanned
        : 0,
    selectedNotes: Array.isArray(record.selectedNotes)
      ? record.selectedNotes.flatMap((item) => {
          const parsed = parseSelectedNote(item);
          return parsed ? [parsed] : [];
        })
      : [],
  };
}

/**
 * 让网关 AI 对当前攻略生成修改提案。返回值只是候选 Trip Pack，
 * 调用方必须展示 diff 并得到用户确认后才能替换草稿或写入本地。
 */
export async function reviseGuidePack(
  config: GuideGatewayConfig,
  input: GuideRevisionRequest,
  options: GuideRequestOptions = {},
): Promise<GuideRevisionResult> {
  const instruction = input.instruction.trim();
  if (!instruction) {
    throw new GuideGatewayError('BAD_REQUEST', '请填写希望 AI 如何修改这份攻略。');
  }
  const data = await requestGuideJson<unknown>(config, '/v1/agent/revise', {
    method: 'POST',
    body: { pack: input.pack, instruction },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.build,
  });
  if (
    !isRecord(data) ||
    !isRecord(data.pack) ||
    !isRecord(data.pack.trip) ||
    !Array.isArray(data.pack.pois) ||
    !Array.isArray(data.pack.days) ||
    !Array.isArray(data.pack.foods) ||
    !Array.isArray(data.pack.guide) ||
    !Array.isArray(data.pack.sources)
  ) {
    throw invalidResponse('AI 修改提案');
  }
  return {
    pack: data.pack as unknown as TripPack,
    issues: Array.isArray(data.issues) ? (data.issues as ValidationIssue[]) : [],
    warnings: Array.isArray(data.warnings)
      ? data.warnings.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

/**
 * 下载草稿素材图片。素材地址可匿名访问，因此不附带访问令牌；相对地址按服务地址解析。
 */
export async function fetchGuideAsset(
  config: GuideGatewayConfig,
  url: string,
  options: GuideRequestOptions = {},
): Promise<GuideAssetData> {
  const target = resolveGuideResourceUrl(config.endpoint, url);
  if (!/^https?:\/\//i.test(target)) {
    throw new GuideGatewayError('INVALID_ASSET_URL', '图片地址无效，请重新生成草稿后再保存。');
  }
  const fetchImpl = typeof fetch === 'function' ? fetch : null;
  if (!fetchImpl) {
    throw new GuideGatewayError('FETCH_UNAVAILABLE', '当前环境不支持网络请求，无法下载图片。');
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.asset);
  const timeoutMessage = '图片下载超时，请重试保存。';
  try {
    let response: Response;
    try {
      response = await fetchImpl(target, {
        method: 'GET',
        headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5' },
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut || controller.signal.aborted) {
        throw new GuideGatewayError('ASSET_TIMEOUT', timeoutMessage, { retryable: true });
      }
      throw new GuideGatewayError(
        'ASSET_NETWORK',
        '图片下载失败，无法连接图片地址。请检查网络后重试保存。',
        { retryable: true },
      );
    }
    if (!response.ok) {
      throw new GuideGatewayError(
        'ASSET_FETCH_FAILED',
        `图片下载失败（HTTP ${response.status}），请重试保存。`,
        { retryable: response.status >= 500 || response.status === 429, status: response.status },
      );
    }
    const contentType =
      (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    let buffer: ArrayBuffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (error) {
      if (timedOut || controller.signal.aborted) {
        throw new GuideGatewayError('ASSET_TIMEOUT', timeoutMessage, { retryable: true });
      }
      throw new GuideGatewayError('ASSET_NETWORK', '读取图片内容失败，请重试保存。', {
        retryable: true,
      });
    }
    if (buffer.byteLength === 0) {
      throw new GuideGatewayError('ASSET_EMPTY', '图片内容为空，请重新生成草稿后再保存。');
    }
    return { bytes: new Uint8Array(buffer), contentType };
  } finally {
    clearTimeout(timer);
  }
}

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

/** 把图片字节转为 data URL；优先采用响应类型，缺失或不合法时按包内扩展名推断。 */
export function imageBytesToDataUrl(bytes: Uint8Array, contentType: string, path: string): string {
  const normalizedType = contentType.trim().toLowerCase();
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  const mime = normalizedType.startsWith('image/')
    ? normalizedType
    : (IMAGE_MIME_BY_EXTENSION[extension] ?? 'application/octet-stream');
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}
