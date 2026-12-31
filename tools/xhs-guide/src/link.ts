import { GuideError } from './errors.js';
import { asRecord, decodeHtml, parseNoteCard, parseCount } from './parse.js';
import type { ResolvedNoteLink, XhsNote } from './types.js';

const NOTE_ID_RE = /^[0-9a-fA-F]{24}$/;
const MAX_HTML_BYTES = 8 * 1024 * 1024;

const DESKTOP_HEADERS: Record<string, string> = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  referer: 'https://www.xiaohongshu.com/',
  'cache-control': 'no-cache',
};

// 分享链接的公开页在部分 UA 下只返回空壳状态（无 noteDetailMap），
// 移动端精简请求头反而能读到 noteData；作为无 Cookie 时的兜底再试一次。
const PUBLIC_FALLBACK_HEADERS: Record<string, string> = {
  'user-agent':
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36',
  accept: 'text/html',
};

export function isAllowedXhsHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com' || host.endsWith('.xhslink.com');
}

export function extractFirstUrl(text: string): string | null {
  const match = /https?:\/\/[^\s"'<>]+/i.exec(text);
  return match ? match[0].replace(/[),.;!?，。；！？）]+$/u, '') : null;
}

function directNoteLink(url: URL): ResolvedNoteLink | null {
  if (!isAllowedXhsHost(url.hostname)) return null;
  const match = /\/(?:explore|discovery\/item|notes?)\/([0-9a-fA-F]{24})/.exec(url.pathname);
  if (!match?.[1]) return null;
  const noteId = match[1];
  const xsecToken = url.searchParams.get('xsec_token') ?? '';
  const xsecSource = url.searchParams.get('xsec_source') ?? (xsecToken ? 'pc_search' : '');
  return { noteId, xsecToken, xsecSource, url: url.toString() };
}

export interface ResolveOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/**
 * 接受整段分享文案或 URL；短链逐跳验证域名，避免被当作通用 SSRF 代理。
 */
export async function resolveNoteUrl(input: string, options: ResolveOptions = {}): Promise<ResolvedNoteLink> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const extracted = extractFirstUrl(input.trim());
  if (!extracted) throw new GuideError('UNSUPPORTED_URL', '没有识别到小红书链接；请粘贴带 https:// 的分享链接');
  let current: URL;
  try {
    current = new URL(extracted);
  } catch {
    throw new GuideError('UNSUPPORTED_URL', '链接格式不正确');
  }
  if (!isAllowedXhsHost(current.hostname)) {
    throw new GuideError('UNSUPPORTED_URL', '只支持 xiaohongshu.com / xhslink.com 链接');
  }
  if (current.protocol !== 'https:' && current.protocol !== 'http:') {
    throw new GuideError('UNSUPPORTED_URL', '只支持 http/https 链接');
  }

  for (let hop = 0; hop < 5; hop += 1) {
    const direct = directNoteLink(current);
    if (direct) return direct;
    if (!current.hostname.toLowerCase().endsWith('xhslink.com')) {
      throw new GuideError('UNSUPPORTED_URL', '链接不是笔记页面；支持 /explore/、/discovery/item/ 或 /note/ 链接');
    }
    let response: Response;
    try {
      response = await fetchImpl(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: { ...DESKTOP_HEADERS, ...options.headers },
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
    } catch (error) {
      throw new GuideError('NETWORK', '短链解析失败，请检查网络或直接粘贴完整笔记链接', { cause: error });
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status < 300 || response.status >= 400) {
      throw new GuideError('PARSE_FAILED', `短链返回 HTTP ${response.status}，未找到笔记地址`);
    }
    const location = response.headers.get('location');
    if (!location) throw new GuideError('PARSE_FAILED', '短链没有返回跳转地址');
    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      throw new GuideError('PARSE_FAILED', '短链跳转地址格式异常');
    }
    if (!isAllowedXhsHost(next.hostname)) {
      throw new GuideError('UNSUPPORTED_URL', '短链跳转到了非小红书域名，已停止解析');
    }
    current = next;
  }
  throw new GuideError('LIMIT', '短链跳转次数过多');
}

export function parseNoteIdOrUrl(input: string): ResolvedNoteLink | null {
  const trimmed = input.trim();
  if (NOTE_ID_RE.test(trimmed)) {
    return { noteId: trimmed, xsecToken: '', xsecSource: '', url: `https://www.xiaohongshu.com/explore/${trimmed}` };
  }
  const extracted = extractFirstUrl(trimmed);
  if (!extracted) return null;
  try {
    return directNoteLink(new URL(extracted));
  } catch {
    return null;
  }
}

function metaTagMap(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  const metaRe = /<meta\b[^>]*>/gi;
  for (const match of html.matchAll(metaRe)) {
    const attributes = new Map<string, string>();
    for (const attribute of match[0].matchAll(/([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes.set(attribute[1]!.toLowerCase(), decodeHtml(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
    }
    const key = attributes.get('property') ?? attributes.get('name');
    const content = attributes.get('content');
    if (key && content !== undefined) tags.set(key.toLowerCase(), content.trim());
  }
  return tags;
}

function findBalancedEnd(text: string, openIndex: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

function replaceUndefinedOutsideStrings(text: string): string {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (text.startsWith('undefined', index)) {
      const before = index === 0 ? '' : text[index - 1]!;
      const after = text[index + 9] ?? '';
      if (!/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after)) {
        output += 'null';
        index += 8;
        continue;
      }
    }
    output += char;
  }
  return output;
}

/** 页面状态里会出现 `new Set([...])`，这是 JS 字面量而不是 JSON；只做列表降级，不执行页面脚本。 */
function replaceSetConstructors(text: string): string {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (text.startsWith('new Set(', index)) {
      const open = index + 'new Set'.length;
      let depth = 0;
      let innerString = false;
      let innerEscaped = false;
      let end = -1;
      for (let cursor = open; cursor < text.length; cursor += 1) {
        const inner = text[cursor]!;
        if (innerString) {
          if (innerEscaped) innerEscaped = false;
          else if (inner === '\\') innerEscaped = true;
          else if (inner === '"') innerString = false;
          continue;
        }
        if (inner === '"') {
          innerString = true;
          continue;
        }
        if (inner === '(') depth += 1;
        else if (inner === ')') {
          depth -= 1;
          if (depth === 0) {
            end = cursor;
            break;
          }
        }
      }
      if (end > open) {
        const inner = text.slice(open + 1, end).trim();
        output += inner.startsWith('[') && inner.endsWith(']') ? inner : '[]';
        index = end;
        continue;
      }
    }
    output += char;
  }
  return output;
}

/** 从页面脚本提取 `__INITIAL_STATE__`，容忍其中出现 JavaScript 的 undefined。 */
export function extractInitialState(html: string): unknown {
  for (const marker of ['window.__INITIAL_STATE__=', 'window.__INITIAL_STATE__ =', '__INITIAL_STATE__=']) {
    const markerIndex = html.indexOf(marker);
    if (markerIndex < 0) continue;
    const start = html.indexOf('{', markerIndex + marker.length);
    if (start < 0) continue;
    const end = findBalancedEnd(html, start);
    if (end < 0) continue;
    const candidate = replaceUndefinedOutsideStrings(replaceSetConstructors(html.slice(start, end)));
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      continue;
    }
  }
  return null;
}

function findNoteCard(state: unknown, noteId: string): Record<string, unknown> | null {
  const root = asRecord(state);
  if (!root) return null;
  const noteRoot = asRecord(root.note);
  const map = asRecord(noteRoot?.noteDetailMap);
  const direct = asRecord(map?.[noteId]);
  if (direct) {
    const nested = asRecord(asRecord(asRecord(direct.data)?.noteData)?.data);
    for (const candidate of [direct.note, nested, asRecord(direct.data)?.noteData, direct]) {
      const record = asRecord(candidate);
      if (record && (record.title !== undefined || record.imageList !== undefined || record.desc !== undefined)) return record;
    }
  }

  const queue: Array<{ value: unknown; depth: number }> = [{ value: state, depth: 0 }];
  const seen = new Set<object>();
  let visited = 0;
  while (queue.length > 0 && visited < 60_000) {
    const current = queue.shift();
    if (!current || current.depth > 8) continue;
    const record = asRecord(current.value);
    if (!record) continue;
    if (seen.has(record)) continue;
    seen.add(record);
    visited += 1;
    const id = String(record.noteId ?? record.note_id ?? record.id ?? '');
    if (id === noteId && (record.title !== undefined || record.desc !== undefined || record.imageList !== undefined)) {
      return record;
    }
    for (const value of Object.values(record)) {
      if (typeof value === 'object' && value !== null) queue.push({ value, depth: current.depth + 1 });
    }
  }
  return null;
}

export function parsePublicNoteHtml(html: string, link: ResolvedNoteLink): XhsNote {
  const meta = metaTagMap(html);
  const state = extractInitialState(html);
  const card = findNoteCard(state, link.noteId);
  const titleFromMeta = (meta.get('og:title') ?? meta.get('twitter:title') ?? '').replace(/\s*[-|]\s*小红书\s*$/u, '').trim();
  const descFromMeta = meta.get('og:description') ?? meta.get('description') ?? '';
  const imageFromMeta = meta.get('og:image') ?? meta.get('twitter:image') ?? /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i.exec(html)?.[1] ?? null;
  const statsOverride = {
    ...(meta.has('og:xhs:note_like') ? { liked: parseCount(meta.get('og:xhs:note_like')) } : {}),
    ...(meta.has('og:xhs:note_collect') ? { collected: parseCount(meta.get('og:xhs:note_collect')) } : {}),
    ...(meta.has('og:xhs:note_comment') ? { commented: parseCount(meta.get('og:xhs:note_comment')) } : {}),
  };

  const synthetic = card ?? {
    noteId: link.noteId,
    title: titleFromMeta,
    desc: descFromMeta,
    imageList: imageFromMeta ? [imageFromMeta] : [],
  };
  const note = parseNoteCard(synthetic, {
    noteId: link.noteId,
    xsecToken: link.xsecToken,
    xsecSource: link.xsecSource || 'pc_search',
    url: link.url,
    source: 'page',
    titleFallback: titleFromMeta,
    descFallback: descFromMeta,
    statsOverride,
    imageFallbacks: imageFromMeta ? [imageFromMeta] : [],
  });
  if (!note || !note.title) {
    throw new GuideError(
      'PARSE_FAILED',
      '未能从页面读取笔记。链接可能已失效、需要登录，或小红书调整了页面结构；请配置登录态后重试。',
    );
  }
  return note;
}

export interface PublicPageOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  cookie?: string | null;
}

export async function fetchPublicNote(link: ResolvedNoteLink, options: PublicPageOptions = {}): Promise<XhsNote> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const load = async (headers: Record<string, string>): Promise<XhsNote> => {
    let response: Response;
    try {
      response = await fetchImpl(link.url, {
        method: 'GET',
        redirect: 'follow',
        headers,
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
    } catch (error) {
      throw new GuideError('NETWORK', '读取小红书笔记页面失败，请检查网络后重试', { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      throw new GuideError('UNAUTHENTICATED', '小红书拒绝访问该笔记页面，请检查链接或登录态');
    }
    if (!response.ok) {
      throw new GuideError('UPSTREAM', `小红书页面返回 HTTP ${response.status}`);
    }
    const finalUrl = response.url;
    if (finalUrl) {
      try {
        if (!isAllowedXhsHost(new URL(finalUrl).hostname)) {
          throw new GuideError('UNSUPPORTED_URL', '页面被重定向到非小红书域名，已停止解析');
        }
      } catch (error) {
        if (error instanceof GuideError) throw error;
      }
    }
    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (contentLength > MAX_HTML_BYTES) throw new GuideError('LIMIT', '笔记页面过大，已停止读取');
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_HTML_BYTES) throw new GuideError('LIMIT', '笔记页面过大，已停止读取');
    return parsePublicNoteHtml(new TextDecoder('utf-8').decode(buffer), link);
  };

  const headers: Record<string, string> = { ...DESKTOP_HEADERS };
  if (options.cookie) headers.cookie = options.cookie;
  try {
    return await load(headers);
  } catch (error) {
    if (options.cookie || !(error instanceof GuideError) || error.code !== 'PARSE_FAILED') throw error;
  }
  return load(PUBLIC_FALLBACK_HEADERS);
}
