import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { cookieFingerprint, cookieHasSession, parseCookiePairs, requireSearchCookie } from './cookie.js';
import { GuideError, isGuideError } from './errors.js';
import { MemoryCache, SerialRateLimiter } from './limiter.js';
import { parseFeedItems, parseSearchItems } from './parse.js';
import type { SignatureProvider } from './signature.js';
import type { XhsNote, XhsSearchResult, XhsSort } from './types.js';

const XHS_BASE_URL = 'https://edith.xiaohongshu.com';
const SEARCH_API = '/api/sns/web/v1/search/notes';
const FEED_API = '/api/sns/web/v1/feed';
/**
 * 实测小红书搜索接口只返回 page_size=20 的结果：
 * 传 1/3/6/8/10 都会成功返回但 items 为空。因此上游固定请求 20 条，
 * 再在网关按调用方 page/pageSize 切片和缓存。
 */
const UPSTREAM_SEARCH_PAGE_SIZE = 20;
const SORT_VALUE: Record<XhsSort, string> = {
  general: 'general',
  latest: 'time_descending',
  popular: 'popularity_descending',
};

function randomHex(length: number): string {
  return randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

export interface XhsApiClientOptions {
  getCookie: () => string | null;
  signer: SignatureProvider;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  minIntervalMs?: number;
  cacheTtlMs?: number;
  baseUrl?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface ApiEnvelope {
  success?: boolean;
  code?: number | string;
  msg?: string;
  data?: Record<string, unknown>;
}

interface SearchPage {
  notes: XhsNote[];
  hasMore: boolean;
}

export class XhsApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly limiter: SerialRateLimiter;
  private readonly searchCache: MemoryCache<SearchPage>;
  private readonly noteCache: MemoryCache<XhsNote>;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: XhsApiClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.baseUrl = options.baseUrl ?? XHS_BASE_URL;
    this.sleep = options.sleep ?? ((ms) => delay(ms));
    this.limiter = new SerialRateLimiter(options.minIntervalMs ?? 1_200, options.now, this.sleep);
    this.searchCache = new MemoryCache<SearchPage>(options.cacheTtlMs ?? 180_000, options.now);
    this.noteCache = new MemoryCache<XhsNote>(options.cacheTtlMs ?? 180_000, options.now);
  }

  /** 未传 cookie 时使用网关默认会话；传入时按调用方用户的小红书会话访问。 */
  private resolveCookie(cookieOverride?: string | null): string | null {
    return cookieOverride === undefined ? this.options.getCookie() : cookieOverride;
  }

  hasSession(cookieOverride?: string | null): boolean {
    const cookie = this.resolveCookie(cookieOverride);
    return Boolean(cookie && cookieHasSession(cookie));
  }

  async search(
    keyword: string,
    sort: XhsSort = 'general',
    page = 1,
    pageSize = 20,
    cookieOverride?: string | null,
  ): Promise<XhsSearchResult> {
    const cleanKeyword = keyword.trim();
    if (!cleanKeyword) throw new GuideError('BAD_REQUEST', '搜索关键词不能为空');
    if (cleanKeyword.length > 80) throw new GuideError('LIMIT', '搜索关键词不能超过 80 个字符');
    if (!Number.isInteger(page) || page < 1 || page > 50) throw new GuideError('BAD_REQUEST', 'page 必须是 1-50 的整数');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 20) {
      throw new GuideError('BAD_REQUEST', 'pageSize 必须是 1-20 的整数');
    }
    if (!Object.hasOwn(SORT_VALUE, sort)) throw new GuideError('BAD_REQUEST', 'sort 只能是 general / latest / popular');

    const cookie = this.resolveCookie(cookieOverride);
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    const firstPage = Math.floor(start / UPSTREAM_SEARCH_PAGE_SIZE) + 1;
    const lastPage = Math.floor((end - 1) / UPSTREAM_SEARCH_PAGE_SIZE) + 1;
    const notes: XhsNote[] = [];
    let hasMore = false;
    for (let upstreamPage = firstPage; upstreamPage <= lastPage; upstreamPage += 1) {
      const raw = await this.searchUpstreamPage(cleanKeyword, sort, upstreamPage, cookie, cookieOverride);
      notes.push(...raw.notes);
      if (upstreamPage === lastPage) hasMore = raw.hasMore;
    }
    const offset = start - (firstPage - 1) * UPSTREAM_SEARCH_PAGE_SIZE;
    return {
      keyword: cleanKeyword,
      sort,
      page,
      pageSize,
      hasMore,
      notes: notes.slice(offset, offset + pageSize),
    };
  }

  private async searchUpstreamPage(
    keyword: string,
    sort: XhsSort,
    upstreamPage: number,
    cookie: string | null,
    cookieOverride?: string | null,
  ): Promise<SearchPage> {
    const cacheKey = `${cookieFingerprint(cookie ?? '')}|${sort}|${upstreamPage}|${keyword}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached) return cached;

    const response = await this.apiPost(
      SEARCH_API,
      {
        keyword,
        page: upstreamPage,
        page_size: UPSTREAM_SEARCH_PAGE_SIZE,
        search_id: randomHex(21),
        sort: 'general',
        note_type: 0,
        ext_flags: [],
        filters: [
          { tags: [SORT_VALUE[sort]], type: 'sort_type' },
          { tags: ['不限'], type: 'filter_note_type' },
          { tags: ['不限'], type: 'filter_note_time' },
          { tags: ['不限'], type: 'filter_note_range' },
          { tags: ['不限'], type: 'filter_pos_distance' },
        ],
        geo: '',
        image_formats: ['jpg', 'webp', 'avif'],
      },
      true,
      cookieOverride,
    );
    const data = response.data ?? {};
    const page: SearchPage = {
      hasMore: Boolean(data.has_more ?? data.hasMore),
      notes: parseSearchItems(data.items),
    };
    this.searchCache.set(cacheKey, page);
    return page;
  }

  async getNote(
    noteId: string,
    xsecToken = '',
    xsecSource = 'pc_search',
    cookieOverride?: string | null,
  ): Promise<XhsNote> {
    if (!/^[0-9a-fA-F]{24}$/.test(noteId)) throw new GuideError('BAD_REQUEST', '小红书笔记 ID 格式不正确');
    const cookie = this.resolveCookie(cookieOverride);
    const cacheKey = `${cookieFingerprint(cookie ?? '')}|${noteId}|${xsecToken}|${xsecSource}`;
    const cached = this.noteCache.get(cacheKey);
    if (cached) return cached;
    const response = await this.apiPost(
      FEED_API,
      {
        source_note_id: noteId,
        image_formats: ['jpg', 'webp', 'avif'],
        extra: { need_body_topic: '1' },
        xsec_source: xsecSource || 'pc_search',
        xsec_token: xsecToken,
      },
      true,
      cookieOverride,
    );
    const note = parseFeedItems(response.data?.items, { noteId, xsecToken, xsecSource });
    if (!note) throw new GuideError('NOT_FOUND', '小红书没有返回这篇笔记，可能已删除或需要重新登录');
    this.noteCache.set(cacheKey, note);
    return note;
  }

  /** 用一次最小搜索确认 Cookie 是否仍然有效；不返回任何 Cookie 内容。 */
  async verifySession(cookieOverride?: string | null): Promise<{ ok: true }> {
    await this.search('旅行', 'general', 1, 1, cookieOverride);
    return { ok: true };
  }

  /** 无需登录的公开页面兜底；有登录态时页面请求也会带上 Cookie。 */
  async publicPage(noteId: string, cookieOverride?: string | null): Promise<XhsNote | null> {
    const cookie = this.resolveCookie(cookieOverride);
    const { fetchPublicNote } = await import('./link.js');
    return fetchPublicNote(
      {
        noteId,
        xsecToken: '',
        xsecSource: '',
        url: `https://www.xiaohongshu.com/explore/${noteId}`,
      },
      { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs, cookie },
    );
  }

  private async apiPost(
    api: string,
    data: Record<string, unknown>,
    requireLogin: boolean,
    cookieOverride?: string | null,
  ): Promise<ApiEnvelope> {
    const resolved = this.resolveCookie(cookieOverride);
    const cookie = requireLogin ? requireSearchCookie(resolved) : resolved;
    if (!cookie) throw new GuideError('UNAUTHENTICATED', '需要先配置小红书登录态');
    let lastNetworkError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.limiter.run(async () => {
          const pairs = parseCookiePairs(cookie);
          const signed = await this.options.signer.sign({
            api,
            data,
            a1: pairs.get('a1') ?? '',
            method: 'POST',
          });
          const headers: Record<string, string> = {
            authority: 'edith.xiaohongshu.com',
            accept: 'application/json, text/plain, */*',
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'content-type': 'application/json;charset=UTF-8',
            origin: 'https://www.xiaohongshu.com',
            referer: 'https://www.xiaohongshu.com/',
            'user-agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
            'x-s': signed.xs,
            'x-t': signed.xt,
            'x-s-common': signed.xsCommon,
            'x-b3-traceid': randomHex(16),
            'x-mns': 'unload',
            ...(signed.xrayTraceId ? { 'x-xray-traceid': signed.xrayTraceId } : {}),
            cookie,
          };
          return this.fetchImpl(`${this.baseUrl}${api}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(data),
            signal: AbortSignal.timeout(this.timeoutMs),
          });
        });
        return await this.parseEnvelope(response);
      } catch (error) {
        if (isGuideError(error)) {
          if (error.code !== 'NETWORK' || attempt === 1) throw error;
          lastNetworkError = error;
        } else {
          lastNetworkError = error;
        }
        await this.sleep(600);
      }
    }
    throw new GuideError('NETWORK', '访问小红书失败，请检查网关网络后重试', { cause: lastNetworkError });
  }

  private async parseEnvelope(response: Response): Promise<ApiEnvelope> {
    if (response.status === 401 || response.status === 403) {
      throw new GuideError('UNAUTHENTICATED', '小红书登录态已失效，请重新登录');
    }
    if (response.status === 461 || response.status === 471) {
      throw new GuideError('RISK_CONTROL', '小红书触发了人机校验，请稍后再试，不要频繁请求');
    }
    if (!response.ok) throw new GuideError('UPSTREAM', `小红书接口返回 HTTP ${response.status}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new GuideError('PARSE_FAILED', '小红书接口返回的不是 JSON', { cause: error });
    }
    if (typeof body !== 'object' || body === null) throw new GuideError('PARSE_FAILED', '小红书接口返回格式异常');
    const envelope = body as ApiEnvelope;
    if (envelope.success === false) {
      const code = String(envelope.code ?? '');
      const message = typeof envelope.msg === 'string' ? envelope.msg : '';
      if (code === '300011' || message.includes('异常')) {
        throw new GuideError('RISK_CONTROL', `小红书风控拦截（${code || '未知'}）：${message || '请求过于频繁'}`);
      }
      if (code === '-100' || code === '-101' || message.includes('登录')) {
        throw new GuideError('UNAUTHENTICATED', `小红书登录态失效：${message || code}`);
      }
      throw new GuideError('UPSTREAM', `小红书接口失败（${code || '未知'}）：${message || '无错误说明'}`);
    }
    return envelope;
  }
}
