import type { AbortSignalLike } from '../abort';
import { isLocalAgentError, LocalAgentError } from '../errors';
import {
  clearAndroidXhsCookie,
  getAndroidXhsLoginSupport,
  readAndroidXhsCookie,
} from '../../services/xhs-login';
import { LocalXhsClient } from './client';
import { cookieHasSession } from './cookie';
import { LocalXhsSigner } from './signer';
import { resolveXhsLink } from './link';
import type { XhsNote, XhsSearchResult, XhsSort } from './types';

export interface LocalXhsSessionStatus {
  supported: boolean;
  configured: boolean;
  reason: string;
}

export interface XhsReadNoteArgs {
  url?: string;
  noteId?: string;
  xsecToken?: string;
  xsecSource?: string;
}

export interface XhsToolService {
  search(
    keyword: string,
    sort: XhsSort,
    limit: number,
    signal?: AbortSignalLike,
  ): Promise<XhsSearchResult>;
  readNote(args: XhsReadNoteArgs, signal?: AbortSignalLike): Promise<XhsNote>;
}

export interface XhsClientLike {
  search(
    keyword: string,
    sort: XhsSort,
    page: number,
    pageSize: number,
    options?: { signal?: AbortSignalLike },
  ): Promise<XhsSearchResult>;
  getNote(
    noteId: string,
    xsecToken?: string,
    xsecSource?: string,
    options?: { signal?: AbortSignalLike },
  ): Promise<XhsNote>;
  verifySession(options?: { signal?: AbortSignalLike }): Promise<{ ok: true }>;
  clearCache(): void;
}

function readCookieSafely(): string | null {
  try {
    return readAndroidXhsCookie();
  } catch {
    return null;
  }
}

export function parseXhsNoteUrl(input: string): {
  noteId: string;
  xsecToken: string;
  xsecSource: string;
} {
  const raw = input.trim();
  const match = /(?:explore|discovery\/item|note)\/([0-9a-fA-F]{24})/.exec(raw);
  if (!match) {
    if (/xhslink\.com|xhslink\.cn/i.test(raw)) {
      throw new LocalAgentError(
        'BAD_REQUEST',
        '暂不支持小红书短链接，请提供笔记的完整链接或 noteId。',
      );
    }
    throw new LocalAgentError('BAD_REQUEST', '无法识别小红书笔记链接');
  }
  const tokenMatch = /[?&]xsec_token=([^&#]+)/.exec(raw);
  const sourceMatch = /[?&]xsec_source=([^&#]+)/.exec(raw);
  let xsecToken = '';
  let xsecSource = '';
  try {
    xsecToken = tokenMatch ? decodeURIComponent(tokenMatch[1]!) : '';
    xsecSource = sourceMatch ? decodeURIComponent(sourceMatch[1]!) : '';
  } catch {
    // 参数编码异常时保持空值，让上游返回可读错误。
  }
  return { noteId: match[1]!, xsecToken, xsecSource };
}

/**
 * 纯单机版小红书服务：Cookie 只从本 App 的 WebView CookieManager 读取，
 * 不再上传网关、也不额外复制到 uni 存储。搜索/读笔记由本地签名与传输完成。
 */
export class LocalXhsService implements XhsToolService {
  private readonly client: XhsClientLike;

  constructor(options: { client?: XhsClientLike } = {}) {
    this.client =
      options.client ??
      new LocalXhsClient({
        getCookie: readCookieSafely,
        signer: new LocalXhsSigner(),
      });
  }

  getStatus(): LocalXhsSessionStatus {
    const support = getAndroidXhsLoginSupport();
    if (!support.supported) {
      return { supported: false, configured: false, reason: support.reason };
    }
    const cookie = readCookieSafely();
    return {
      supported: true,
      configured: cookieHasSession(cookie),
      reason: '',
    };
  }

  async search(
    keyword: string,
    sort: XhsSort,
    limit: number,
    signal?: AbortSignalLike,
  ): Promise<XhsSearchResult> {
    const count = Math.max(1, Math.min(10, Math.floor(limit) || 6));
    return this.client.search(keyword, sort, 1, count, signal ? { signal } : {});
  }

  async readNote(args: XhsReadNoteArgs, signal?: AbortSignalLike): Promise<XhsNote> {
    let noteId = args.noteId?.trim() ?? '';
    let xsecToken = args.xsecToken?.trim() ?? '';
    let xsecSource = args.xsecSource?.trim() ?? '';
    if (!noteId && args.url) {
      let parsed: ReturnType<typeof parseXhsNoteUrl>;
      try {
        parsed = parseXhsNoteUrl(args.url);
      } catch (error) {
        // read_xhs_note 也支持 xhslink 短链：只解析一次跳转，再按完整笔记阅读。
        if (
          isLocalAgentError(error) &&
          error.code === 'BAD_REQUEST' &&
          /xhslink/i.test(args.url)
        ) {
          const resolved = await resolveXhsLink(args.url, signal ? { signal } : {});
          parsed = {
            noteId: resolved.noteId,
            xsecToken: resolved.xsecToken,
            xsecSource: resolved.xsecSource,
          };
        } else {
          throw error;
        }
      }
      noteId = parsed.noteId;
      xsecToken ||= parsed.xsecToken;
      xsecSource ||= parsed.xsecSource;
    }
    if (!noteId) {
      throw new LocalAgentError('BAD_REQUEST', '需要提供小红书笔记链接或 noteId');
    }
    return this.client.getNote(
      noteId,
      xsecToken,
      xsecSource || 'pc_search',
      signal ? { signal } : {},
    );
  }

  async verify(): Promise<{ ok: true }> {
    return this.client.verifySession();
  }

  logout(): void {
    clearAndroidXhsCookie();
    this.client.clearCache();
  }
}
