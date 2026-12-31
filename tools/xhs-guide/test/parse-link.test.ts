import { describe, expect, it } from 'vitest';
import {
  extractFirstUrl,
  extractInitialState,
  fetchPublicNote,
  parseNoteIdOrUrl,
  parsePublicNoteHtml,
  resolveNoteUrl,
} from '../src/link.js';
import { parseCount, parseNoteCard } from '../src/parse.js';
import {
  catchGuideError,
  catchGuideErrorAsync,
  createFetchMock,
  NOTE_ID,
  NOTE_ID_2,
} from './helpers.js';

const NOTE_URL = `https://www.xiaohongshu.com/explore/${NOTE_ID}`;

describe('parseCount', () => {
  it.each([
    ['1.2万', 12_000],
    ['3k+', 3_000],
    ['1.5w', 15_000],
    ['12,345', 12_345],
    ['2.5 K', 2_500],
    ['1234', 1_234],
    ['0', 0],
    ['', 0],
    ['abc', 0],
    [12, 12],
    [-5, 0],
    [null, 0],
    [undefined, 0],
  ])('parseCount(%j) → %i', (input, expected) => {
    expect(parseCount(input)).toBe(expected);
  });
});

describe('parseNoteCard', () => {
  it('解析 snake_case 的搜索卡片', () => {
    const card = {
      note_id: NOTE_ID,
      display_title: '重庆三日路线',
      desc: '解放碑到洪崖洞，再吃一顿火锅。',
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
      image_list: [
        { url_default: 'https://sns-webpic-qc.xhscdn.com/first.jpg' },
        {
          info_list: [
            { image_scene: 'WB_DFT', url: 'https://sns-webpic-qc.xhscdn.com/second.webp' },
          ],
        },
      ],
      tag_list: [{ name: '重庆' }, { tag_name: '路线' }, { name: '重庆' }],
      time: 1_700_000_000_000,
      type: 'normal',
      xsec_token: 'tok-snake',
    };

    const note = parseNoteCard(card, { source: 'search', xsecSource: 'pc_search' })!;
    expect(note).not.toBeNull();
    expect(note.noteId).toBe(NOTE_ID);
    expect(note.title).toBe('重庆三日路线');
    expect(note.desc).toBe('解放碑到洪崖洞，再吃一顿火锅。');
    expect(note.author).toEqual({
      id: 'user-1',
      name: '攻略作者',
      avatar: 'https://sns-webpic-qc.xhscdn.com/avatar.jpg',
    });
    expect(note.stats).toEqual({ liked: 12_000, collected: 3_000, commented: 88, shared: 9 });
    expect(note.cover).toBe('https://sns-webpic-qc.xhscdn.com/first.jpg');
    expect(note.images).toEqual([
      'https://sns-webpic-qc.xhscdn.com/first.jpg',
      'https://sns-webpic-qc.xhscdn.com/second.webp',
    ]);
    expect(note.tags).toEqual(['重庆', '路线']);
    expect(note.publishedAt).toBe('2023-11-14T22:13:20.000Z');
    expect(note.noteType).toBe('normal');
    expect(note.xsecToken).toBe('tok-snake');
    expect(note.xsecSource).toBe('pc_search');
    expect(note.url).toBe(
      `${NOTE_URL}?xsec_token=tok-snake&xsec_source=pc_search`,
    );
    expect(note.source).toBe('search');
  });

  it('解析 camelCase 的 API 卡片，并支持 statsOverride / context', () => {
    const card = {
      noteId: NOTE_ID_2,
      displayTitle: '视频笔记',
      desc: '视频正文',
      userInfo: {
        userId: 'user-2',
        nickName: '作者二',
        image: 'https://sns-webpic-qc.xhscdn.com/avatar-2.jpg',
      },
      interactInfo: {
        likedCount: '5',
        collectedCount: '6',
        commentCount: '7',
        shareCount: '8',
      },
      imageList: [{ urlDefault: 'https://sns-webpic-qc.xhscdn.com/camel.jpg' }],
      tagList: ['视频', '重庆'],
      publishTime: '2026-01-02T03:04:05.000Z',
      noteType: 'video',
      xsecToken: 'tok-camel',
    };

    const note = parseNoteCard(card, {
      source: 'api',
      xsecToken: 'ctx-token',
      xsecSource: 'pc_feed',
      statsOverride: { liked: 999 },
    })!;
    expect(note.noteId).toBe(NOTE_ID_2);
    expect(note.title).toBe('视频笔记');
    expect(note.author).toMatchObject({ id: 'user-2', name: '作者二' });
    expect(note.author.avatar).toBe('https://sns-webpic-qc.xhscdn.com/avatar-2.jpg');
    expect(note.stats).toEqual({ liked: 999, collected: 6, commented: 7, shared: 8 });
    expect(note.cover).toBe('https://sns-webpic-qc.xhscdn.com/camel.jpg');
    expect(note.publishedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(note.noteType).toBe('video');
    expect(note.xsecToken).toBe('tok-camel');
    expect(note.xsecSource).toBe('pc_feed');
    expect(note.url).toBe(
      `https://www.xiaohongshu.com/explore/${NOTE_ID_2}?xsec_token=tok-camel&xsec_source=pc_feed`,
    );
    expect(note.source).toBe('api');
  });

  it('缺少 noteId 时返回 null', () => {
    expect(parseNoteCard({ title: '没有 ID' }, { source: 'search' })).toBeNull();
    expect(parseNoteCard(null, { source: 'search' })).toBeNull();
  });
});

describe('extractFirstUrl', () => {
  it('提取首个链接并去掉尾部中英文标点', () => {
    expect(extractFirstUrl(`看看这篇 ${NOTE_URL}，`)).toBe(NOTE_URL);
    expect(extractFirstUrl(`看看这篇 ${NOTE_URL}。`)).toBe(NOTE_URL);
    expect(extractFirstUrl(`链接（https://xhslink.com/abc）`)).toBe('https://xhslink.com/abc');
    expect(extractFirstUrl('see https://xhslink.com/a, then open.')).toBe('https://xhslink.com/a');
  });

  it('没有链接时返回 null', () => {
    expect(extractFirstUrl('这不是链接')).toBeNull();
    expect(extractFirstUrl('')).toBeNull();
  });
});

describe('resolveNoteUrl', () => {
  it('直接识别 /explore 链接并保留 xsec 参数，不发起网络请求', async () => {
    const mock = createFetchMock(() => {
      throw new Error('直接链接不应发起网络请求');
    });
    const input = `分享 ${NOTE_URL}?xsec_token=tok&xsec_source=pc_feed ，`;
    const result = await resolveNoteUrl(input, { fetchImpl: mock.fetchImpl });
    expect(mock.calls).toHaveLength(0);
    expect(result).toEqual({
      noteId: NOTE_ID,
      xsecToken: 'tok',
      xsecSource: 'pc_feed',
      url: `${NOTE_URL}?xsec_token=tok&xsec_source=pc_feed`,
    });
  });

  it('识别 /discovery/item 链接', async () => {
    const result = await resolveNoteUrl(`https://www.xiaohongshu.com/discovery/item/${NOTE_ID}`);
    expect(result.noteId).toBe(NOTE_ID);
    expect(result.xsecToken).toBe('');
    expect(result.xsecSource).toBe('');
  });

  it('解析 xhslink 短链的单次 302 跳转', async () => {
    const target = `${NOTE_URL}?xsec_token=short-token&xsec_source=pc_share`;
    const mock = createFetchMock(
      () => new Response(null, { status: 302, headers: { location: target } }),
    );
    const result = await resolveNoteUrl('https://xhslink.com/a/abc', { fetchImpl: mock.fetchImpl });

    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.url).toBe('https://xhslink.com/a/abc');
    expect(mock.calls[0]!.init?.method).toBe('GET');
    expect(mock.calls[0]!.init?.redirect).toBe('manual');
    expect(result).toEqual({
      noteId: NOTE_ID,
      xsecToken: 'short-token',
      xsecSource: 'pc_share',
      url: target,
    });
  });

  it('逐跳解析短链，直到到达笔记地址', async () => {
    const hop2 = 'https://xhslink.com/b/next';
    const target = `${NOTE_URL}?xsec_token=multi&xsec_source=pc_share`;
    const mock = createFetchMock((_url, _init, callIndex) =>
      new Response(null, {
        status: 302,
        headers: { location: callIndex === 0 ? hop2 : target },
      }),
    );
    const result = await resolveNoteUrl('https://xhslink.com/a/start', { fetchImpl: mock.fetchImpl });
    expect(mock.calls.map((call) => call.url)).toEqual(['https://xhslink.com/a/start', hop2]);
    expect(result.noteId).toBe(NOTE_ID);
    expect(result.xsecToken).toBe('multi');
  });

  it('拒绝跳转到非小红书域名', async () => {
    const mock = createFetchMock(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: `https://evil.example/explore/${NOTE_ID}` },
        }),
    );
    const error = await catchGuideErrorAsync(() =>
      resolveNoteUrl('https://xhslink.com/a/start', { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('UNSUPPORTED_URL');
    expect(mock.calls).toHaveLength(1);
  });

  it('初始链接不是小红书域名时直接拒绝，不发起请求', async () => {
    const mock = createFetchMock(() => {
      throw new Error('不应请求非小红书地址');
    });
    const error = await catchGuideErrorAsync(() =>
      resolveNoteUrl(`https://evil.example/explore/${NOTE_ID}`, { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('UNSUPPORTED_URL');
    expect(mock.calls).toHaveLength(0);
  });

  it('短链跳转次数超限时抛出 LIMIT', async () => {
    const mock = createFetchMock(
      (_url, _init, callIndex) =>
        new Response(null, {
          status: 302,
          headers: { location: `https://xhslink.com/hop${callIndex + 1}` },
        }),
    );
    const error = await catchGuideErrorAsync(() =>
      resolveNoteUrl('https://xhslink.com/start', { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('LIMIT');
    expect(mock.calls).toHaveLength(5);
  });
});

describe('extractInitialState', () => {
  it('把字符串外的 undefined 转为 null，并保留字符串里的 undefined', () => {
    const html =
      '<script>window.__INITIAL_STATE__={"a":undefined,"arr":[1,undefined,null],' +
      '"s":"undefined { not } real","escaped":"say \\"undefined\\"","nested":{"x":undefined}}</script>';
    const state = extractInitialState(html) as {
      a: unknown;
      arr: unknown[];
      s: string;
      escaped: string;
      nested: { x: unknown };
    };
    expect(state.a).toBeNull();
    expect(state.arr).toEqual([1, null, null]);
    expect(state.s).toBe('undefined { not } real');
    expect(state.escaped).toBe('say "undefined"');
    expect(state.nested.x).toBeNull();
  });

  it('兼容等号两侧有空格的 window.__INITIAL_STATE__ = 写法', () => {
    const html = '<script>window.__INITIAL_STATE__ = {"note":undefined,"ok":true};</script>';
    expect(extractInitialState(html)).toEqual({ note: null, ok: true });
  });

  it('缺失或损坏的状态返回 null', () => {
    expect(extractInitialState('<html><body>no state</body></html>')).toBeNull();
    expect(extractInitialState('window.__INITIAL_STATE__={broken')).toBeNull();
  });
});

describe('parsePublicNoteHtml', () => {
  const link = {
    noteId: NOTE_ID,
    xsecToken: 'page-token',
    xsecSource: 'pc_search',
    url: `${NOTE_URL}?xsec_token=page-token&xsec_source=pc_search`,
  };

  it('从 meta 标签提取笔记、互动数据与封面', () => {
    const html = [
      '<html><head>',
      '<meta property="og:title" content="重庆&amp;江景攻略 - 小红书">',
      '<meta property="og:description" content="解放碑与洪崖洞的路线">',
      '<meta property="og:image" content="https://sns-webpic-qc.xhscdn.com/meta-cover.jpg">',
      '<meta property="og:xhs:note_like" content="1.2万">',
      '<meta property="og:xhs:note_collect" content="3k+">',
      '<meta property="og:xhs:note_comment" content="88">',
      '</head><body></body></html>',
    ].join('');

    const note = parsePublicNoteHtml(html, link);
    expect(note.noteId).toBe(NOTE_ID);
    expect(note.title).toBe('重庆&江景攻略');
    expect(note.desc).toBe('解放碑与洪崖洞的路线');
    expect(note.stats).toEqual({ liked: 12_000, collected: 3_000, commented: 88, shared: 0 });
    expect(note.cover).toBe('https://sns-webpic-qc.xhscdn.com/meta-cover.jpg');
    expect(note.images).toEqual(['https://sns-webpic-qc.xhscdn.com/meta-cover.jpg']);
    expect(note.author.name).toBe('小红书用户');
    expect(note.xsecToken).toBe('page-token');
    expect(note.xsecSource).toBe('pc_search');
    expect(note.url).toBe(link.url);
    expect(note.source).toBe('page');
  });

  it('从 __INITIAL_STATE__ 的 noteDetailMap 提取完整笔记', () => {
    const state = {
      note: {
        noteDetailMap: {
          [NOTE_ID]: {
            note: {
              noteId: NOTE_ID,
              title: '来自页面状态',
              desc: '状态里的正文',
              user: {
                userId: 'user-3',
                nickName: '状态作者',
                image: 'https://sns-webpic-qc.xhscdn.com/avatar-3.jpg',
              },
              interactInfo: {
                likedCount: '100',
                collectedCount: '20',
                commentCount: '3',
                shareCount: '1',
              },
              imageList: [{ urlDefault: 'https://sns-webpic-qc.xhscdn.com/state.jpg' }],
              tagList: [{ name: '路线' }],
              time: 1_710_000_000_000,
              type: 'normal',
            },
          },
        },
      },
    };
    const html = [
      '<html><head><meta property="og:title" content="会被状态覆盖的标题"></head><body>',
      `<script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script>`,
      '</body></html>',
    ].join('');

    const note = parsePublicNoteHtml(html, link);
    expect(note.title).toBe('来自页面状态');
    expect(note.desc).toBe('状态里的正文');
    expect(note.author).toEqual({
      id: 'user-3',
      name: '状态作者',
      avatar: 'https://sns-webpic-qc.xhscdn.com/avatar-3.jpg',
    });
    expect(note.stats).toEqual({ liked: 100, collected: 20, commented: 3, shared: 1 });
    expect(note.cover).toBe('https://sns-webpic-qc.xhscdn.com/state.jpg');
    expect(note.tags).toEqual(['路线']);
    expect(note.publishedAt).toBe(new Date(1_710_000_000_000).toISOString());
    expect(note.xsecToken).toBe('page-token');
    expect(note.url).toBe(link.url);
    expect(note.source).toBe('page');
  });

  it('没有标题的页面抛出 PARSE_FAILED', () => {
    const html = '<html><head><meta property="og:title" content=" - 小红书"></head><body>空</body></html>';
    const error = catchGuideError(() => parsePublicNoteHtml(html, link));
    expect(error.code).toBe('PARSE_FAILED');
    expect(catchGuideError(() => parsePublicNoteHtml('<html><body>nothing</body></html>', link)).code).toBe(
      'PARSE_FAILED',
    );
  });
});

describe('fetchPublicNote', () => {
  const link = {
    noteId: NOTE_ID,
    xsecToken: 'page-token',
    xsecSource: 'app_share',
    url: `${NOTE_URL}?xsec_token=page-token&xsec_source=app_share`,
  };

  it('桌面请求头只返回空壳时，用移动端精简请求头重试并读取 noteData', async () => {
    const mobileState = {
      noteData: {
        data: {
          noteData: {
            noteId: NOTE_ID,
            title: '移动端页面里的攻略',
            desc: '解放碑到洪崖洞',
            user: { userId: 'user-9', nickName: '页面作者' },
            interactInfo: { likedCount: '12', collectedCount: '3', commentCount: '1', shareCount: '0' },
            imageList: [{ url: 'https://sns-webpic-qc.xhscdn.com/mobile.jpg' }],
          },
        },
      },
    };
    const mock = createFetchMock((_url, _init, callIndex) => {
      if (callIndex === 0) return new Response('<html><body>login shell</body></html>', { status: 200 });
      return new Response(`<script>window.__INITIAL_STATE__=${JSON.stringify(mobileState)}</script>`, {
        status: 200,
      });
    });

    const note = await fetchPublicNote(link, { fetchImpl: mock.fetchImpl });
    expect(note.title).toBe('移动端页面里的攻略');
    expect(note.author.name).toBe('页面作者');
    expect(note.images).toEqual(['https://sns-webpic-qc.xhscdn.com/mobile.jpg']);
    expect(mock.calls).toHaveLength(2);
    const fallbackHeaders = mock.calls[1]!.init?.headers as Record<string, string>;
    expect(fallbackHeaders['user-agent']).toContain('Android');
    expect(fallbackHeaders.cookie).toBeUndefined();
  });

  it('配置了 Cookie 时解析失败不切换为匿名请求', async () => {
    const mock = createFetchMock(() => new Response('<html><body>login shell</body></html>', { status: 200 }));
    const error = await catchGuideErrorAsync(() =>
      fetchPublicNote(link, { fetchImpl: mock.fetchImpl, cookie: 'a1=fake; web_session=fake' }),
    );
    expect(error.code).toBe('PARSE_FAILED');
    expect(mock.calls).toHaveLength(1);
  });
});

describe('parseNoteIdOrUrl', () => {
  it('接受纯 noteId、explore 链接与 discovery 链接', () => {
    expect(parseNoteIdOrUrl(NOTE_ID)).toEqual({
      noteId: NOTE_ID,
      xsecToken: '',
      xsecSource: '',
      url: NOTE_URL,
    });
    expect(parseNoteIdOrUrl(`${NOTE_URL}?xsec_token=tok`)).toMatchObject({
      noteId: NOTE_ID,
      xsecToken: 'tok',
    });
    expect(parseNoteIdOrUrl(`https://www.xiaohongshu.com/discovery/item/${NOTE_ID}`)).toMatchObject({
      noteId: NOTE_ID,
    });
  });

  it('拒绝非笔记链接与非 24 位 ID', () => {
    expect(parseNoteIdOrUrl('not-a-note-id')).toBeNull();
    expect(parseNoteIdOrUrl('https://evil.example/explore/64a1b2c3d4e5f60718293a4b')).toBeNull();
  });
});
