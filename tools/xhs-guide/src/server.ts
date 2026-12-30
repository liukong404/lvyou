import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { GuideError, publicError, redactSecrets } from './errors.js';
import { downloadImage } from './images.js';
import type { GuideService, BuildPackRequest, AutoPlanRequest } from './service.js';
import type { GuideConfig, NoteRef, XhsNote, XhsSort } from './types.js';

const MAX_BODY_BYTES = 1024 * 1024;
const SORTS: readonly XhsSort[] = ['general', 'latest', 'popular'];

export interface GatewayServerOptions {
  service: GuideService;
  config: GuideConfig;
  token: string;
  version?: string;
  now?: () => number;
  log?: (line: string) => void;
  fetchImpl?: typeof fetch;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-length', Buffer.byteLength(payload));
  res.end(payload);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new GuideError('BAD_REQUEST', '请求体必须使用 application/json');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new GuideError('LIMIT', '请求体超过 1MB 上限');
    chunks.push(buffer);
  }
  if (size === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new GuideError('BAD_REQUEST', '请求体不是合法 JSON 对象');
  }
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new GuideError('BAD_REQUEST', `${key} 必须是字符串`);
  return value;
}

function numberField(body: Record<string, unknown>, key: string, fallback: number): number {
  const value = body[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new GuideError('BAD_REQUEST', `${key} 必须是整数`);
  return value;
}

function sanitizeOrigin(req: IncomingMessage, config: GuideConfig): string {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
  const protocol = forwardedProto === 'https' ? 'https' : 'http';
  const host = String(req.headers.host ?? '');
  if (/^[A-Za-z0-9.:\-\[\]]{1,120}$/.test(host)) return `${protocol}://${host}`;
  return `${protocol}://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`;
}

function canonicalQuery(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([key]) => key !== 's')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

export function signResource(resourcePath: string, params: Record<string, string>, ttlSeconds: number, secret: string, nowSeconds: number): string {
  const all = new URLSearchParams({ ...params, e: String(nowSeconds + ttlSeconds) });
  const canonical = canonicalQuery(all);
  const signature = createHmac('sha256', secret).update(`${resourcePath}\n${canonical}`).digest('base64url');
  return `${resourcePath}?${canonical}&s=${signature}`;
}

export function verifySignedResource(url: URL, secret: string, nowSeconds: number): boolean {
  const supplied = url.searchParams.get('s') ?? '';
  const expires = Number(url.searchParams.get('e') ?? '0');
  if (!supplied || !Number.isFinite(expires) || expires < nowSeconds) return false;
  const canonical = canonicalQuery(url.searchParams);
  const expected = createHmac('sha256', secret).update(`${url.pathname}\n${canonical}`).digest('base64url');
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function allowedOrigin(origin: string, config: GuideConfig): boolean {
  // Android WebView / uni-app 打包后常见 file:// 或 null 来源；请求仍必须携带网关 Token。
  if (origin === 'null' || origin.startsWith('file://') || origin.startsWith('capacitor://') || origin.startsWith('ionic://')) return true;
  if (config.allowedOrigins.includes('*')) return true;
  if (config.allowedOrigins.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function applyCors(req: IncomingMessage, res: ServerResponse, config: GuideConfig): void {
  const origin = String(req.headers.origin ?? '');
  if (!origin) return;
  if (!allowedOrigin(origin, config)) {
    throw new GuideError('UNSUPPORTED_URL', '该网页来源未获准访问个人攻略网关');
  }
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('vary', 'Origin');
  res.setHeader('access-control-allow-methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('access-control-allow-headers', 'Authorization, Content-Type, X-Lvyou-Token');
  res.setHeader('access-control-max-age', '600');
}

function extractToken(req: IncomingMessage): string {
  const authorization = String(req.headers.authorization ?? '');
  if (authorization.toLowerCase().startsWith('bearer ')) return authorization.slice(7).trim();
  const header = req.headers['x-lvyou-token'];
  return typeof header === 'string' ? header : '';
}

function tokenMatches(supplied: string, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseNoteRefs(value: unknown): NoteRef[] {
  if (!Array.isArray(value) || value.length === 0) throw new GuideError('BAD_REQUEST', 'notes 必须是非空数组');
  if (value.length > 12) throw new GuideError('LIMIT', '一次最多选择 12 篇笔记');
  return value.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new GuideError('BAD_REQUEST', 'notes 中的每一项必须是对象');
    }
    const raw = item as Record<string, unknown>;
    const ref: NoteRef = {
      ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
      ...(typeof raw.noteId === 'string' ? { noteId: raw.noteId } : {}),
      ...(typeof raw.xsecToken === 'string' ? { xsecToken: raw.xsecToken } : {}),
      ...(typeof raw.xsecSource === 'string' ? { xsecSource: raw.xsecSource } : {}),
      ...(typeof raw.library === 'boolean' ? { library: raw.library } : {}),
      ...(typeof raw.batchId === 'string' ? { batchId: raw.batchId } : {}),
    };
    if (!ref.url && !ref.noteId) throw new GuideError('BAD_REQUEST', '笔记引用需要 url 或 noteId');
    return ref;
  });
}

export function createGatewayServer(options: GatewayServerOptions): Server {
  const { service, config, token } = options;
  const version = options.version ?? '0.1.0';
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.error(line));
  const imageTtlSeconds = Math.max(60, Math.floor(config.imageProxyTtlMs / 1000));
  const fetchImpl = options.fetchImpl ?? fetch;

  function decorateNote(note: XhsNote, origin: string) {
    const decorate = (url: string | null) =>
      url
        ? `${origin}${signResource('/v1/image', { u: url }, imageTtlSeconds, token, Math.floor(now() / 1000))}`
        : null;
    return {
      ...note,
      coverProxy: decorate(note.cover),
      imageProxies: note.images.map((url) => decorate(url)).filter((url): url is string => Boolean(url)),
    };
  }

  function decorateBuild(origin: string, result: Awaited<ReturnType<GuideService['buildPack']>>) {
    const assets = result.imagePaths.map((imagePath) => ({
      path: imagePath,
      url: `${origin}${signResource(
        `/v1/drafts/${encodeURIComponent(result.draftId)}/images/${encodeURIComponent(imagePath.replace(/^images\//, ''))}`,
        {},
        imageTtlSeconds * 6,
        token,
        Math.floor(now() / 1000),
      )}`,
    }));
    return { ...result, assets };
  }

  async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestUrl = new URL(req.url ?? '/', 'http://gateway.local');
    const method = req.method ?? 'GET';
    const origin = sanitizeOrigin(req, config);
    if (method === 'OPTIONS') {
      applyCors(req, res, config);
      res.statusCode = 204;
      res.end();
      return;
    }
    applyCors(req, res, config);

    const signedImageRoute =
      method === 'GET' &&
      ((requestUrl.pathname === '/v1/image' && verifySignedResource(requestUrl, token, Math.floor(now() / 1000))) ||
        (requestUrl.pathname.match(/^\/v1\/drafts\/[A-Za-z0-9_-]{1,80}\/images\/[^/]+$/) !== null &&
          verifySignedResource(requestUrl, token, Math.floor(now() / 1000))));

    if (!signedImageRoute) {
      if (requestUrl.pathname !== '/health' && !tokenMatches(extractToken(req), token)) {
        json(res, 401, { error: { code: 'UNAUTHENTICATED', message: '缺少或错误的攻略网关 Token', retryable: false } });
        return;
      }
    }

    if (method === 'GET' && requestUrl.pathname === '/health') {
      json(res, 200, { ok: true, service: 'xhs-guide', version });
      return;
    }
    if (method === 'GET' && requestUrl.pathname === '/v1/health') {
      json(res, 200, {
        ok: true,
        version,
        session: service.sessionStatus(),
        llmConfigured: Boolean(config.llm),
        llmModel: config.llm?.model ?? null,
        amapConfigured: Boolean(config.amapKey),
      });
      return;
    }
    if (method === 'GET' && requestUrl.pathname === '/v1/session') {
      json(res, 200, { session: service.sessionStatus() });
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/session') {
      const body = await readJson(req);
      const cookie = stringField(body, 'cookie');
      if (!cookie) throw new GuideError('BAD_REQUEST', 'cookie 不能为空');
      json(res, 200, { session: await service.setCookie(cookie) });
      return;
    }
    if (method === 'DELETE' && requestUrl.pathname === '/v1/session') {
      json(res, 200, { session: await service.clearCookie() });
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/session/verify') {
      json(res, 200, await service.verifySession());
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/search') {
      const body = await readJson(req);
      const keyword = stringField(body, 'keyword') ?? '';
      const sort = (stringField(body, 'sort') ?? 'general') as XhsSort;
      if (!SORTS.includes(sort)) throw new GuideError('BAD_REQUEST', 'sort 只能是 general / latest / popular');
      const page = numberField(body, 'page', 1);
      const pageSize = numberField(body, 'pageSize', 20);
      const result = await service.search(keyword, sort, page, pageSize);
      json(res, 200, { ...result, notes: result.notes.map((note) => decorateNote(note, origin)) });
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/notes/resolve') {
      const body = await readJson(req);
      const url = stringField(body, 'url');
      if (!url) throw new GuideError('BAD_REQUEST', 'url 不能为空');
      json(res, 200, await service.resolveLink(url));
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/notes/detail') {
      const body = await readJson(req);
      const note = await service.getNote({
        ...(typeof body.url === 'string' ? { url: body.url } : {}),
        ...(typeof body.noteId === 'string' ? { noteId: body.noteId } : {}),
        ...(typeof body.xsecToken === 'string' ? { xsecToken: body.xsecToken } : {}),
        ...(typeof body.xsecSource === 'string' ? { xsecSource: body.xsecSource } : {}),
        ...(typeof body.library === 'boolean' ? { library: body.library } : {}),
        ...(typeof body.batchId === 'string' ? { batchId: body.batchId } : {}),
      });
      json(res, 200, { note: decorateNote(note, origin) });
      return;
    }
    if (method === 'GET' && requestUrl.pathname === '/v1/library') {
      const catalog = await service.libraryCatalog();
      json(res, 200, catalog);
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/library/import') {
      const body = await readJson(req);
      const url = stringField(body, 'url') ?? stringField(body, 'link') ?? '';
      const categoryValue = body.category;
      let category: string[] | string | undefined;
      if (typeof categoryValue === 'string') category = categoryValue;
      else if (Array.isArray(categoryValue)) {
        if (categoryValue.some((item) => typeof item !== 'string')) {
          throw new GuideError('BAD_REQUEST', 'category 必须是字符串或字符串数组');
        }
        category = categoryValue as string[];
      } else if (categoryValue !== undefined && categoryValue !== null) {
        throw new GuideError('BAD_REQUEST', 'category 必须是字符串或字符串数组');
      }
      const batchId = stringField(body, 'batchId');
      const result = await service.importLibraryLink({
        url,
        ...(category !== undefined ? { category } : {}),
        ...(batchId ? { batchId } : {}),
      });
      json(res, 200, { ok: true, result });
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/library/hide') {
      const body = await readJson(req);
      const batchId = stringField(body, 'batchId') ?? '';
      const noteId = stringField(body, 'noteId') ?? '';
      const hidden = body.hidden === undefined ? true : body.hidden;
      if (typeof hidden !== 'boolean') throw new GuideError('BAD_REQUEST', 'hidden 必须是布尔值');
      const reason = stringField(body, 'reason');
      const result = await service.setLibraryNoteHidden(batchId, noteId, hidden, reason);
      json(res, 200, { ok: true, result });
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/packs/build') {
      const body = await readJson(req);
      const request: BuildPackRequest = {
        ...(stringField(body, 'cityAdminCode') ? { cityAdminCode: stringField(body, 'cityAdminCode') } : {}),
        ...(stringField(body, 'cityName') ? { cityName: stringField(body, 'cityName') } : {}),
        ...(stringField(body, 'startDate') ? { startDate: stringField(body, 'startDate') } : {}),
        ...(stringField(body, 'endDate') ? { endDate: stringField(body, 'endDate') } : {}),
        ...(stringField(body, 'title') ? { title: stringField(body, 'title') } : {}),
        ...(stringField(body, 'preference') ? { preference: stringField(body, 'preference') } : {}),
        notes: parseNoteRefs(body.notes),
        includeImages: body.includeImages !== false,
      };
      const result = await service.buildPack(request);
      json(res, 200, decorateBuild(origin, result));
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/agent/plan') {
      const body = await readJson(req);
      const request: AutoPlanRequest = {
        ...(stringField(body, 'cityAdminCode') ? { cityAdminCode: stringField(body, 'cityAdminCode') } : {}),
        ...(stringField(body, 'cityName') ? { cityName: stringField(body, 'cityName') } : {}),
        ...(stringField(body, 'startDate') ? { startDate: stringField(body, 'startDate') } : {}),
        ...(stringField(body, 'endDate') ? { endDate: stringField(body, 'endDate') } : {}),
        ...(stringField(body, 'title') ? { title: stringField(body, 'title') } : {}),
        ...(stringField(body, 'instruction') ? { instruction: stringField(body, 'instruction') } : {}),
        includeImages: body.includeImages !== false,
      };
      const result = await service.autoPlan(request);
      json(res, 200, decorateBuild(origin, result));
      return;
    }
    if (method === 'POST' && requestUrl.pathname === '/v1/agent/revise') {
      const body = await readJson(req);
      const instruction = stringField(body, 'instruction') ?? '';
      if (!body.pack || typeof body.pack !== 'object' || Array.isArray(body.pack)) {
        throw new GuideError('BAD_REQUEST', 'pack 必须是 Trip Pack 对象');
      }
      const result = await service.revisePack(body.pack, instruction);
      json(res, 200, result);
      return;
    }
    const draftMatch = /^\/v1\/drafts\/([A-Za-z0-9_-]{1,80})$/.exec(requestUrl.pathname);
    if (method === 'GET' && draftMatch?.[1]) {
      const draft = await service.getDraft(draftMatch[1]);
      const assets = Object.keys(draft.images).map((imagePath) => ({
        path: imagePath,
        url: `${origin}${signResource(
          `/v1/drafts/${encodeURIComponent(draft.id)}/images/${encodeURIComponent(imagePath.replace(/^images\//, ''))}`,
          {},
          imageTtlSeconds * 6,
          token,
          Math.floor(now() / 1000),
        )}`,
      }));
      json(res, 200, { draftId: draft.id, pack: draft.pack, assets });
      return;
    }
    const lvpackMatch = /^\/v1\/drafts\/([A-Za-z0-9_-]{1,80})\/lvpack$/.exec(requestUrl.pathname);
    if (method === 'GET' && lvpackMatch?.[1]) {
      const bytes = await service.getDraftZip(lvpackMatch[1]);
      res.statusCode = 200;
      res.setHeader('content-type', 'application/zip');
      res.setHeader('content-disposition', `attachment; filename="${lvpackMatch[1]}.lvpack"`);
      res.setHeader('content-length', bytes.length);
      res.end(Buffer.from(bytes));
      return;
    }
    const draftImageMatch = /^\/v1\/drafts\/([A-Za-z0-9_-]{1,80})\/images\/([^/]+)$/.exec(requestUrl.pathname);
    if (method === 'GET' && draftImageMatch?.[1] && draftImageMatch[2] && signedImageRoute) {
      const draft = await service.getDraft(draftImageMatch[1]);
      const file = decodeURIComponent(draftImageMatch[2]);
      const image = draft.images[`images/${file}`];
      if (!image) throw new GuideError('NOT_FOUND', '草稿图片不存在');
      const extension = file.split('.').pop()?.toLowerCase();
      res.statusCode = 200;
      res.setHeader('content-type', extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg');
      res.setHeader('cache-control', 'private, max-age=300');
      res.setHeader('content-length', image.byteLength);
      res.end(Buffer.from(image));
      return;
    }
    if (method === 'GET' && requestUrl.pathname === '/v1/image' && signedImageRoute) {
      const imageUrl = requestUrl.searchParams.get('u') ?? '';
      const downloaded = await downloadImage(imageUrl, { fetchImpl, timeoutMs: config.requestTimeoutMs });
      res.statusCode = 200;
      res.setHeader('content-type', downloaded.contentType);
      res.setHeader('cache-control', 'private, max-age=300');
      res.setHeader('content-length', downloaded.bytes.length);
      res.end(downloaded.bytes);
      return;
    }
    if (method === 'DELETE' && draftMatch?.[1]) {
      await service.deleteDraft(draftMatch[1]);
      json(res, 200, { ok: true });
      return;
    }
    json(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在', retryable: false } });
  }

  return createServer((req, res) => {
    const started = Date.now();
    handler(req, res)
      .catch((error) => {
        const guideError = error instanceof GuideError ? error : new GuideError('UPSTREAM', '攻略网关内部错误');
        const payload = publicError(guideError);
        if (!(error instanceof GuideError)) {
          log(`[xhs-guide] internal error: ${redactSecrets(error instanceof Error ? error.message : String(error), [token])}`);
        }
        if (!res.headersSent) json(res, guideError.status, { error: payload });
        else res.end();
      })
      .finally(() => {
        if (options.log) log(`[xhs-guide] ${req.method} ${(req.url ?? '').split('?')[0]} ${res.statusCode} ${Date.now() - started}ms`);
      });
  });
}
