import { describe, expect, it } from 'vitest';
import { XhsApiClient } from '../src/client.js';
import type { SignInput } from '../src/signature.js';
import {
  catchGuideErrorAsync,
  createFetchMock,
  jsonResponse,
  makeSignatureProvider,
  NOTE_ID,
  NOTE_ID_2,
  TEST_COOKIE,
} from './helpers.js';

function searchEnvelope(): unknown {
  return {
    success: true,
    code: 0,
    data: {
      has_more: true,
      items: [
        {
          id: NOTE_ID,
          model_type: 'note',
          xsec_token: 'tok-search',
          xsec_source: 'pc_search',
          note_card: {
            display_title: '重庆三日路线',
            desc: '解放碑到洪崖洞',
            user: {
              user_id: 'user-1',
              nickname: '攻略作者',
              avatar: 'https://sns-webpic-qc.xhscdn.com/avatar.jpg',
            },
            interact_info: {
              liked_count: '1.2万',
              collected_count: '3k+',
              comment_count: '88',
              share_count: '9',
            },
            image_list: [{ url_default: 'https://sns-webpic-qc.xhscdn.com/cover.jpg' }],
            tag_list: [{ name: '重庆' }, { name: '路线' }],
            time: 1_700_000_000_000,
            type: 'normal',
          },
        },
        { id: NOTE_ID_2, model_type: 'video', note_card: { title: '应被跳过' } },
      ],
    },
  };
}

interface SearchRequestBody {
  keyword: string;
  page: number;
  page_size: number;
  sort: string;
  filters: Array<{ tags: string[]; type: string }>;
}

function makeClient(overrides: Partial<ConstructorParameters<typeof XhsApiClient>[0]> = {}) {
  const mock = createFetchMock(() => jsonResponse(searchEnvelope()));
  const signerCalls: SignInput[] = [];
  const client = new XhsApiClient({
    getCookie: () => TEST_COOKIE,
    signer: makeSignatureProvider(signerCalls),
    fetchImpl: mock.fetchImpl,
    minIntervalMs: 0,
    cacheTtlMs: 60_000,
    sleep: async () => {},
    ...overrides,
  });
  return { client, mock, signerCalls };
}

describe('XhsApiClient.search', () => {
  it.each([
    ['general', 'general'],
    ['latest', 'time_descending'],
    ['popular', 'popularity_descending'],
  ] as const)('sort=%s 映射为 filters.sort_type=%s，并带上签名头', async (sort, expectedTag) => {
    const { client, mock, signerCalls } = makeClient();
    const result = await client.search('重庆 攻略', sort, 2, 20);

    expect(mock.calls).toHaveLength(1);
    const call = mock.calls[0]!;
    expect(call.url).toBe('https://edith.xiaohongshu.com/api/sns/web/v1/search/notes');
    expect(call.init?.method).toBe('POST');

    const body = JSON.parse(String(call.init?.body)) as SearchRequestBody;
    expect(body.keyword).toBe('重庆 攻略');
    expect(body.page).toBe(2);
    expect(body.page_size).toBe(20);
    expect(body.sort).toBe('general');
    expect(body.filters.filter((filter) => filter.type === 'sort_type')).toEqual([
      { tags: [expectedTag], type: 'sort_type' },
    ]);

    const headers = call.init?.headers as Record<string, string>;
    expect(headers['x-s']).toBe('xs-from-fake-signer');
    expect(headers['x-t']).toBe('1700000000');
    expect(headers['x-s-common']).toBe('xs-common-from-fake-signer');
    expect(headers['x-xray-traceid']).toBe('trace-from-fake-signer');
    expect(headers.cookie).toBe(TEST_COOKIE);

    expect(signerCalls).toHaveLength(1);
    expect(signerCalls[0]).toMatchObject({
      api: '/api/sns/web/v1/search/notes',
      method: 'POST',
      a1: 'fake-a1-for-tests',
    });

    expect(result).toMatchObject({
      keyword: '重庆 攻略',
      sort,
      page: 2,
      pageSize: 20,
      hasMore: true,
    });
    expect(result.notes).toHaveLength(1);
    const note = result.notes[0]!;
    expect(note.noteId).toBe(NOTE_ID);
    expect(note.title).toBe('重庆三日路线');
    expect(note.desc).toBe('解放碑到洪崖洞');
    expect(note.author.name).toBe('攻略作者');
    expect(note.stats).toEqual({ liked: 12_000, collected: 3_000, commented: 88, shared: 9 });
    expect(note.tags).toEqual(['重庆', '路线']);
    expect(note.xsecToken).toBe('tok-search');
    expect(note.url).toBe(
      `https://www.xiaohongshu.com/explore/${NOTE_ID}?xsec_token=tok-search&xsec_source=pc_search`,
    );
    expect(note.source).toBe('search');
  });

  it('上游固定取 20 条，按调用方 pageSize 切片并复用页缓存', async () => {
    const items = Array.from({ length: 20 }, (_, index) => ({
      id: (index + 1).toString(16).padStart(24, '0'),
      model_type: 'note',
      xsec_token: `tok-${index + 1}`,
      xsec_source: 'pc_search',
      note_card: {
        display_title: `笔记 ${index + 1}`,
        desc: '',
        user: { user_id: 'user-1', nickname: '攻略作者' },
        interact_info: { liked_count: '1' },
        image_list: [],
        tag_list: [],
        time: 1_700_000_000_000,
        type: 'normal',
      },
    }));
    const mock = createFetchMock(() =>
      jsonResponse({ success: true, code: 0, data: { has_more: true, items } }),
    );
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider([]),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      cacheTtlMs: 60_000,
      sleep: async () => {},
    });

    const first = await client.search('重庆', 'general', 1, 5);
    expect(first.notes).toHaveLength(5);
    expect(first.notes[0]?.noteId).toBe('000000000000000000000001');
    const second = await client.search('重庆', 'general', 2, 5);
    expect(second.notes).toHaveLength(5);
    expect(second.notes[0]?.noteId).toBe('000000000000000000000006');
    expect(second.page).toBe(2);
    expect(second.pageSize).toBe(5);
    expect(mock.calls).toHaveLength(1);
    const body = JSON.parse(String(mock.calls[0]?.init?.body)) as SearchRequestBody;
    expect(body.page).toBe(1);
    expect(body.page_size).toBe(20);
  });

  it('相同参数（关键词裁剪后）命中缓存，不重复请求或签名', async () => {
    const { client, mock, signerCalls } = makeClient();
    const first = await client.search('重庆', 'latest', 1, 20);
    const second = await client.search('  重庆  ', 'latest', 1, 20);

    expect(second).toEqual(first);
    expect(mock.calls).toHaveLength(1);
    expect(signerCalls).toHaveLength(1);
  });

  it('cacheTtlMs 到期后重新请求', async () => {
    let now = 1_000_000;
    const mock = createFetchMock(() => jsonResponse(searchEnvelope()));
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      cacheTtlMs: 1_000,
      now: () => now,
      sleep: async () => {},
    });

    await client.search('重庆');
    now += 999;
    await client.search('重庆');
    expect(mock.calls).toHaveLength(1);

    now += 1;
    await client.search('重庆');
    expect(mock.calls).toHaveLength(2);
  });

  it('未配置登录态时抛出 UNAUTHENTICATED，且不请求也不签名', async () => {
    const { client, mock, signerCalls } = makeClient({ getCookie: () => null });
    const error = await catchGuideErrorAsync(() => client.search('重庆'));
    expect(error.code).toBe('UNAUTHENTICATED');
    expect(mock.calls).toHaveLength(0);
    expect(signerCalls).toHaveLength(0);
  });

  it('Cookie 缺少 web_session 时同样抛出 UNAUTHENTICATED', async () => {
    const { client, mock } = makeClient({ getCookie: () => 'a1=only-a1' });
    const error = await catchGuideErrorAsync(() => client.search('重庆'));
    expect(error.code).toBe('UNAUTHENTICATED');
    expect(mock.calls).toHaveLength(0);
  });

  it('接口 code=300011 映射为 RISK_CONTROL', async () => {
    const mock = createFetchMock(() =>
      jsonResponse({ success: false, code: 300011, msg: '访问频繁，请稍后再试' }),
    );
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    const error = await catchGuideErrorAsync(() => client.search('重庆'));
    expect(error.code).toBe('RISK_CONTROL');
    expect(mock.calls).toHaveLength(1);
  });

  it('HTTP 401 映射为 UNAUTHENTICATED 且不重试', async () => {
    const mock = createFetchMock(
      () =>
        new Response(JSON.stringify({ success: false, msg: '未登录' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    const error = await catchGuideErrorAsync(() => client.search('重庆'));
    expect(error.code).toBe('UNAUTHENTICATED');
    expect(mock.calls).toHaveLength(1);
  });

  it('网络错误重试一次后成功，并注入 sleep 记录等待', async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const mock = createFetchMock(() => {
      attempts += 1;
      if (attempts === 1) throw new TypeError('fetch failed');
      return jsonResponse(searchEnvelope());
    });
    const signerCalls: SignInput[] = [];
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(signerCalls),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      cacheTtlMs: 60_000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    const result = await client.search('重庆');
    expect(result.notes).toHaveLength(1);
    expect(mock.calls).toHaveLength(2);
    expect(signerCalls).toHaveLength(2);
    expect(sleeps).toEqual([600]);
  });

  it('连续网络错误重试后抛出 NETWORK', async () => {
    const mock = createFetchMock(() => {
      throw new TypeError('fetch failed');
    });
    const sleeps: number[] = [];
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    const error = await catchGuideErrorAsync(() => client.search('重庆'));
    expect(error.code).toBe('NETWORK');
    expect(mock.calls).toHaveLength(2);
    expect(sleeps).toContain(600);
  });
});

describe('XhsApiClient.getNote', () => {
  it('解析 feed 返回并写入笔记缓存', async () => {
    const feedEnvelope = {
      success: true,
      data: {
        items: [
          {
            id: NOTE_ID,
            note_card: {
              title: 'Feed 标题',
              desc: 'Feed 正文',
              user: { userId: 'user-1', nickname: '作者' },
              interactInfo: {
                likedCount: '9',
                collectedCount: '8',
                commentCount: '7',
                shareCount: '6',
              },
              imageList: [{ urlDefault: 'https://sns-webpic-qc.xhscdn.com/feed.jpg' }],
              tagList: ['标签'],
              publishTime: 1_700_000_000_000,
              type: 'normal',
            },
          },
        ],
      },
    };
    const mock = createFetchMock(() => jsonResponse(feedEnvelope));
    const signerCalls: SignInput[] = [];
    const client = new XhsApiClient({
      getCookie: () => TEST_COOKIE,
      signer: makeSignatureProvider(signerCalls),
      fetchImpl: mock.fetchImpl,
      minIntervalMs: 0,
      cacheTtlMs: 60_000,
      sleep: async () => {},
    });

    const note = await client.getNote(NOTE_ID, 'tok-feed', 'pc_feed');
    expect(note.noteId).toBe(NOTE_ID);
    expect(note.title).toBe('Feed 标题');
    expect(note.desc).toBe('Feed 正文');
    expect(note.author.name).toBe('作者');
    expect(note.stats).toEqual({ liked: 9, collected: 8, commented: 7, shared: 6 });
    expect(note.cover).toBe('https://sns-webpic-qc.xhscdn.com/feed.jpg');
    expect(note.source).toBe('api');
    expect(note.xsecToken).toBe('tok-feed');
    expect(note.xsecSource).toBe('pc_feed');

    expect(mock.calls).toHaveLength(1);
    const call = mock.calls[0]!;
    expect(call.url).toBe('https://edith.xiaohongshu.com/api/sns/web/v1/feed');
    const body = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
    expect(body.source_note_id).toBe(NOTE_ID);
    expect(body.xsec_token).toBe('tok-feed');
    expect(body.xsec_source).toBe('pc_feed');
    expect(body.extra).toEqual({ need_body_topic: '1' });

    const cached = await client.getNote(NOTE_ID, 'tok-feed', 'pc_feed');
    expect(cached).toEqual(note);
    expect(mock.calls).toHaveLength(1);
    expect(signerCalls).toHaveLength(1);
  });

  it('非法 noteId 直接抛出 BAD_REQUEST', async () => {
    const { client, mock } = makeClient();
    const error = await catchGuideErrorAsync(() => client.getNote('not-a-note-id'));
    expect(error.code).toBe('BAD_REQUEST');
    expect(mock.calls).toHaveLength(0);
  });
});
