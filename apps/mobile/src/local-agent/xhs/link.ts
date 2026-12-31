import type { AbortSignalLike } from '../abort';
import { isAbortError, LocalAgentError } from '../errors';
import { parseHttpUrl, resolveHttpUrl } from '../url';

export interface ResolvedXhsLink {
  noteId: string;
  xsecToken: string;
  xsecSource: string;
  url: string;
}

export interface XhsRedirectResult {
  status?: number;
  location?: string | null;
  finalUrl?: string | null;
}

export interface XhsRedirectResolver {
  resolve(url: string, signal?: AbortSignalLike): Promise<XhsRedirectResult>;
}

const NOTE_PATH_RE = /(?:explore|discovery\/item|notes?)\/([0-9a-fA-F]{24})/i;
const URL_RE = /https?:\/\/[^\s"'<>]+/i;
const IMAGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0';

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isAllowedXhsHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'xiaohongshu.com' ||
    host.endsWith('.xiaohongshu.com') ||
    host === 'xhslink.com' ||
    host.endsWith('.xhslink.com')
  );
}

export function extractFirstXhsUrl(input: string): string | null {
  const match = URL_RE.exec(input.trim());
  if (!match) return null;
  return match[0].replace(/[),.;!?，。；！？）]+$/u, '');
}

export function isShortXhsLink(input: string): boolean {
  const extracted = extractFirstXhsUrl(input) ?? input.trim();
  const parsed = parseHttpUrl(extracted);
  if (!parsed) return false;
  return parsed.hostname === 'xhslink.com' || parsed.hostname.endsWith('.xhslink.com');
}

/**
 * 从完整笔记链接、登录页 redirectPath（可能多次 URL 编码）或分享文案里提取 noteId/xsec。
 * 只读取字符串，不执行页面脚本，也不访问非小红书地址。
 */
export function parseNoteFromXhsString(raw: string): ResolvedXhsLink | null {
  let text = raw;
  for (let round = 0; round < 4; round += 1) {
    const match = NOTE_PATH_RE.exec(text);
    if (match) {
      const after = text.slice(match.index);
      const tokenMatch = /[?&]xsec_token=([^&#\s]+)/.exec(after);
      const sourceMatch = /[?&]xsec_source=([^&#\s]+)/.exec(after);
      const noteId = match[1]!;
      const xsecToken = tokenMatch ? safeDecode(tokenMatch[1]!) : '';
      const xsecSource = sourceMatch
        ? safeDecode(sourceMatch[1]!)
        : xsecToken
          ? 'pc_search'
          : '';
      const query = xsecToken
        ? `?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=${encodeURIComponent(xsecSource || 'pc_search')}`
        : '';
      return {
        noteId,
        xsecToken,
        xsecSource,
        url: `https://www.xiaohongshu.com/explore/${noteId}${query}`,
      };
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      break;
    }
    if (decoded === text) break;
    text = decoded;
  }
  return null;
}

interface JavaConnection {
  setInstanceFollowRedirects(value: boolean): void;
  setRequestMethod(value: string): void;
  setConnectTimeout(value: number): void;
  setReadTimeout(value: number): void;
  setRequestProperty(name: string, value: string): void;
  getResponseCode(): number;
  getHeaderField(name: string): string | null;
  disconnect(): void;
}

interface JavaUrl {
  openConnection(): JavaConnection;
}

interface PlusAndroidBridge {
  importClass(name: unknown): unknown;
}

/**
 * Android 原生 HttpURLConnection 默认会跟随重定向；这里显式关闭并读取 Location。
 * 仅访问 xhslink.com / xiaohongshu.com，并把请求限制为短链解析的一次 GET。
 */
async function resolveWithAndroid(
  url: string,
  signal?: AbortSignalLike,
): Promise<XhsRedirectResult> {
  if (signal?.aborted) throw abortError();
  if (typeof plus === 'undefined') {
    throw new LocalAgentError('UPSTREAM', '当前环境不支持解析小红书短链，请粘贴完整笔记链接');
  }
  const bridge = (plus as unknown as { android?: PlusAndroidBridge }).android;
  if (!bridge || typeof bridge.importClass !== 'function') {
    throw new LocalAgentError('UPSTREAM', '当前环境不支持解析小红书短链，请粘贴完整笔记链接');
  }
  try {
    const JavaURL = bridge.importClass('java.net.URL') as new (value: string) => JavaUrl;
    const connection = new JavaURL(url).openConnection();
    bridge.importClass(connection);
    connection.setInstanceFollowRedirects(false);
    connection.setRequestMethod('GET');
    connection.setConnectTimeout(8000);
    connection.setReadTimeout(8000);
    connection.setRequestProperty('User-Agent', IMAGE_UA);
    connection.setRequestProperty(
      'Accept',
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    );
    connection.setRequestProperty('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8');
    connection.setRequestProperty('Referer', 'https://www.xiaohongshu.com/');
    const status = connection.getResponseCode();
    let location: string | null = null;
    if (status >= 300 && status < 400) {
      const raw = connection.getHeaderField('Location');
      if (typeof raw === 'string' && raw.trim()) location = raw.trim();
    }
    connection.disconnect();
    if (signal?.aborted) throw abortError();
    return { status, location };
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    throw new LocalAgentError(
      'NETWORK',
      '小红书短链解析失败，请检查网络或粘贴完整笔记链接',
    );
  }
}

export const androidXhsRedirectResolver: XhsRedirectResolver = {
  resolve: resolveWithAndroid,
};

export interface ResolveLinkOptions {
  resolver?: XhsRedirectResolver;
  signal?: AbortSignalLike;
}

/**
 * 把分享文案/完整链接/短链接解析为 noteId + xsec_token。
 * 短链最多跟随 5 跳，每一跳都必须落在小红书域名内。
 */
export async function resolveXhsLink(
  input: string,
  options: ResolveLinkOptions = {},
): Promise<ResolvedXhsLink> {
  const extracted = extractFirstXhsUrl(input) ?? input.trim();
  if (!extracted) {
    throw new LocalAgentError('BAD_REQUEST', '没有识别到小红书链接，请粘贴分享文案或完整链接');
  }
  let current = parseHttpUrl(extracted);
  if (!current) {
    throw new LocalAgentError('BAD_REQUEST', '小红书链接格式不正确');
  }
  if (!isAllowedXhsHost(current.hostname)) {
    throw new LocalAgentError('BAD_REQUEST', '只支持 xiaohongshu.com / xhslink.com 链接');
  }
  const resolver = options.resolver ?? androidXhsRedirectResolver;
  for (let hop = 0; hop < 5; hop += 1) {
    if (options.signal?.aborted) throw abortError();
    const direct = parseNoteFromXhsString(current.href);
    if (direct) return direct;
    const host = current.hostname.toLowerCase();
    if (host !== 'xhslink.com' && !host.endsWith('.xhslink.com')) {
      throw new LocalAgentError(
        'BAD_REQUEST',
        '链接不是笔记页面；请使用含 noteId 的完整链接，或重新分享笔记',
      );
    }
    const result = await resolver.resolve(current.href, options.signal);
    const candidate = result.location || result.finalUrl || '';
    if (!candidate) {
      throw new LocalAgentError('UPSTREAM', '小红书短链没有返回跳转地址，请粘贴完整笔记链接');
    }
    const parsed = parseNoteFromXhsString(candidate);
    if (parsed) return parsed;
    const nextHref = resolveHttpUrl(candidate, current.href);
    const next = nextHref ? parseHttpUrl(nextHref) : null;
    if (!next) {
      throw new LocalAgentError('UPSTREAM', '小红书短链跳转地址格式异常');
    }
    if (!isAllowedXhsHost(next.hostname)) {
      throw new LocalAgentError('BAD_REQUEST', '小红书短链跳转到了非小红书域名，已停止解析');
    }
    current = next;
  }
  throw new LocalAgentError('LIMIT', '小红书短链跳转次数过多，请粘贴完整笔记链接');
}
