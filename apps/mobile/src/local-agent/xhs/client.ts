import type { AbortSignalLike } from '../abort';
import { isLocalAgentError, LocalAgentError } from '../errors';
import {
  cookieFingerprint,
  cookieHasSession,
  parseCookiePairs,
  requireXhsCookie,
} from './cookie';
import { MemoryCache, SerialRateLimiter } from './limiter';
import { parseFeedItems, parseSearchItems } from './parse';
import { randomBytes } from './crypto-shim';
import type { XhsSigner } from './signer';
import { UniXhsTransport } from './transport';
import type { XhsTransport } from './transport';
import type { XhsNote, XhsSearchResult, XhsSort } from './types';

const XHS_BASE_URL = 'https://edith.xiaohongshu.com';
const SEARCH_API = '/api/sns/web/v1/search/notes';
const FEED_API = '/api/sns/web/v1/feed';
/**
 * 实测小红书搜索接口只返回 page_size=20 的结果：
 * 传 1/3/6/8/10 都会成功返回但 items 为空。因此上游固定请求 20 条，
 * 再在本地按调用方 page/pageSize 切片和缓存。
 */
const UPSTREAM_SEARCH_PAGE_SIZE = 20;
const SORT_VALUE: Record<XhsSort, string> = {
  general: 'general',
  latest: 'time_descending',
  popular: 'popularity_descending',
};
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0';

function randomHex(length: number): string {
  const bytes = randomBytes(Math.ceil(length / 2));
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex.slice(0, length);
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

export interface LocalXhsClientOptions {
  getCookie: () => string | null;
  signer: XhsSigner;
  transport?: XhsTransport;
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

export interface LocalXhsRequestOptions {
  signal?: AbortSignalLike;
}

export class LocalXhsClient {
  private readonly transport: XhsTransport;
  private readonly limiter: SerialRateLimiter;
  private readonly searchCache: MemoryCache<SearchPage>;
  private readonly noteCache: MemoryCache<XhsNote>;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: LocalXhsClientOptions) {
    this.transport = options.transport ?? new UniXhsTransport();
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.baseUrl = options.baseUrl ?? XHS_BASE_URL;
    this.sleep =
      options.sleep ??
      ((ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }));
    this.limiter = new SerialRateLimiter(
      options.minIntervalMs ?? 1_200,
      options.now,
      this.sleep,
    );
    this.searchCache = new MemoryCache<SearchPage>(
      options.cacheTtlMs ?? 180_000,
      options.now,
    );
    this.noteCache = new MemoryCache<XhsNote>(
      options.cacheTtlMs ?? 180_000,
      options.now,
    );
  }

  hasSession(): boolean {
    return cookieHasSession(this.options.getCookie());
  }

  clearCache(): void {
    this.searchCache.clear();
    this.noteCache.clear();
  }

  async search(
    keyword: string,
    sort: XhsSort = 'general',
    page = 1,
    pageSize = 20,
    options: LocalXhsRequestOptions = {},
  ): Promise<XhsSearchResult> {
    const cleanKeyword = keyword.trim();
    if (!cleanKeyword) throw new LocalAgentError('BAD_REQUEST', '搜索关键词不能为空');
    if (cleanKeyword.length > 80) {
      throw new LocalAgentError('LIMIT', '搜索关键词不能超过 80 个字符');
    }
    if (!Number.isInteger(page) || page < 1 || page > 50) {
      throw new LocalAgentError('BAD_REQUEST', 'page 必须是 1-50 的整数');
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 20) {
      throw new LocalAgentError('BAD_REQUEST', 'pageSize 必须是 1-20 的整数');
    }
    if (sort !== 'general' && sort !== 'latest' && sort !== 'popular') {
      throw new LocalAgentError('BAD_REQUEST', 'sort 只能是 general / latest / popular');
    }
    const cookie = requireXhsCookie(this.options.getCookie());
    const fingerprint = cookieFingerprint(cookie);
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    const firstPage = Math.floor(start / UPSTREAM_SEARCH_PAGE_SIZE) + 1;
    const lastPage = Math.floor((end - 1) / UPSTREAM_SEARCH_PAGE_SIZE) + 1;
    const notes: XhsNote[] = [];
    let hasMore = false;
    for (let upstreamPage = firstPage; upstreamPage <= lastPage; upstreamPage += 1) {
      const raw = await this.searchUpstreamPage(
        cleanKeyword,
        sort,
        upstreamPage,
        cookie,
        fingerprint,
        options,
      );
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
    cookie: string,
    fingerprint: string,
    options: LocalXhsRequestOptions,
  ): Promise<SearchPage> {
    const cacheKey = `${fingerprint}|${sort}|${upstreamPage}|${keyword}`;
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
      cookie,
      options,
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
    options: LocalXhsRequestOptions = {},
  ): Promise<XhsNote> {
    if (!/^[0-9a-fA-F]{24}$/.test(noteId)) {
      throw new LocalAgentError('BAD_REQUEST', '小红书笔记 ID 格式不正确');
    }
    const cookie = requireXhsCookie(this.options.getCookie());
    const cacheKey = `${cookieFingerprint(cookie)}|${noteId}|${xsecToken}|${xsecSource}`;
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
      cookie,
      options,
    );
    const note = parseFeedItems(response.data?.items, {
      noteId,
      xsecToken,
      xsecSource,
    });
    if (!note) {
      throw new LocalAgentError(
        'NOT_FOUND',
        '小红书没有返回这篇笔记，可能已删除或需要重新登录',
      );
    }
    this.noteCache.set(cacheKey, note);
    return note;
  }

  /** 用一次最小搜索确认 Cookie 是否仍然有效；不返回任何 Cookie 内容。 */
  async verifySession(options: LocalXhsRequestOptions = {}): Promise<{ ok: true }> {
    await this.search('旅行', 'general', 1, 1, options);
    return { ok: true };
  }

  private async apiPost(
    api: string,
    data: Record<string, unknown>,
    cookie: string,
    options: LocalXhsRequestOptions,
  ): Promise<ApiEnvelope> {
    requireXhsCookie(cookie);
    let lastNetworkError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (options.signal?.aborted) throw abortError();
      try {
        const pairs = parseCookiePairs(cookie);
        const a1 = pairs.get('a1') ?? '';
        const response = await this.limiter.run(async () => {
          if (options.signal?.aborted) throw abortError();
          const signed = await this.options.signer.sign({
            api,
            data,
            a1,
            method: 'POST',
          });
          const headers: Record<string, string> = {
            accept: 'application/json, text/plain, */*',
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'content-type': 'application/json;charset=UTF-8',
            origin: 'https://www.xiaohongshu.com',
            referer: 'https://www.xiaohongshu.com/',
            'user-agent': USER_AGENT,
            'x-s': signed.xs,
            'x-t': signed.xt,
            'x-s-common': signed.xsCommon,
            'x-b3-traceid': signed.b3TraceId ?? randomHex(16),
            'x-mns': 'unload',
            ...(signed.xrayTraceId
              ? { 'x-xray-traceid': signed.xrayTraceId }
              : {}),
            cookie,
          };
          return this.transport.request({
            url: `${this.baseUrl}${api}`,
            headers,
            body: JSON.stringify(data),
            timeoutMs: this.timeoutMs,
            ...(options.signal ? { signal: options.signal } : {}),
          });
        });
        return this.parseEnvelope(response);
      } catch (error) {
        if (isLocalAgentError(error)) {
          if (error.code !== 'NETWORK' || attempt === 1) throw error;
          lastNetworkError = error;
        } else {
          lastNetworkError = error;
        }
        if (options.signal?.aborted) throw abortError();
        await this.sleep(600);
      }
    }
    throw new LocalAgentError(
      'NETWORK',
      lastNetworkError ? '访问小红书失败，请检查网络后重试' : '访问小红书失败，请稍后重试',
      { retryable: true },
    );
  }

  private parseEnvelope(response: {
    statusCode: number;
    data: unknown;
  }): ApiEnvelope {
    if (response.statusCode === 401 || response.statusCode === 403) {
      throw new LocalAgentError('LOGIN_REQUIRED', '小红书登录态已失效，请重新登录');
    }
    if (response.statusCode === 461 || response.statusCode === 471) {
      throw new LocalAgentError(
        'RISK_CONTROL',
        '小红书触发了人机校验，请稍后再试，不要频繁请求',
      );
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new LocalAgentError(
        'UPSTREAM',
        `小红书接口返回 HTTP ${response.statusCode}`,
      );
    }
    let body = response.data;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body) as unknown;
      } catch {
        throw new LocalAgentError('UPSTREAM', '小红书接口返回的不是 JSON');
      }
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new LocalAgentError('UPSTREAM', '小红书接口返回格式异常');
    }
    const envelope = body as ApiEnvelope;
    if (envelope.success === false) {
      const code = String(envelope.code ?? '');
      const message = typeof envelope.msg === 'string' ? envelope.msg : '';
      if (code === '300011' || message.includes('异常')) {
        throw new LocalAgentError(
          'RISK_CONTROL',
          `小红书风控拦截（${code || '未知'}）：${message || '请求过于频繁'}`,
        );
      }
      if (code === '-100' || code === '-101' || message.includes('登录')) {
        throw new LocalAgentError(
          'LOGIN_REQUIRED',
          `小红书登录态失效：${message || code}`,
        );
      }
      throw new LocalAgentError(
        'UPSTREAM',
        `小红书接口失败（${code || '未知'}）：${message || '无错误说明'}`,
      );
    }
    return envelope;
  }
}
