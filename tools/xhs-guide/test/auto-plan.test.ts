import { describe, expect, it, vi } from 'vitest';
import type { XhsApiClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import { GuideError } from '../src/errors.js';
import type { LlmClient } from '../src/llm.js';
import { GuideService } from '../src/service.js';
import type { DraftStore, SessionStore } from '../src/store.js';
import type { XhsNote, XhsSearchResult, XhsSort } from '../src/types.js';
import { catchGuideErrorAsync, makeNote, TEST_COOKIE } from './helpers.js';

const AUTO_REQUEST = {
  cityAdminCode: '500000',
  startDate: '2027-01-01',
  endDate: '2027-01-03',
  includeImages: false,
};

function validPlanOutput(): unknown {
  return {
    title: '重庆 3 天 2 夜',
    summary: '按区域串联，减少折返。',
    pois: [{ name: '解放碑', cat: 'spot', sourceRefs: ['n1'] }],
    days: [{ index: 1, items: [{ poiName: '解放碑', sourceRefs: ['n1'] }] }],
    foods: [],
    guides: [{ section: '路线总览', blocks: [{ type: 'text', content: '第一天渝中，之后按体力补充。' }] }],
    warnings: [],
  };
}

function noteAt(index: number, overrides: Partial<XhsNote> = {}): XhsNote {
  const suffix = index.toString(16).padStart(2, '0');
  const noteId = `64a1b2c3d4e5f60718293b${suffix}`;
  return makeNote({
    noteId,
    title: `重庆攻略 ${index}`,
    desc: `重庆路线、美食与交通 ${index}`,
    author: { id: `user-${index}`, name: `作者 ${index}`, avatar: null },
    stats: { liked: 100 + index, collected: 20 + index, commented: 1, shared: 1 },
    cover: null,
    images: [],
    publishedAt: '2020-01-01T00:00:00.000Z',
    xsecToken: `tok-${index}`,
    xsecSource: 'pc_search',
    url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=tok-${index}&xsec_source=pc_search`,
    ...overrides,
  });
}

interface HarnessOptions {
  search?: (keyword: string, sort: XhsSort) => XhsNote[] | Promise<XhsNote[]>;
  notes?: XhsNote[];
  llm?: LlmClient | null;
  hasSession?: boolean;
}

function makeAutoService(options: HarnessOptions = {}) {
  const notes = new Map((options.notes ?? []).map((note) => [note.noteId, note]));
  const searchImpl = vi.fn(
    async (keyword: string, sort: XhsSort, page: number, pageSize: number): Promise<XhsSearchResult> => ({
      keyword,
      sort,
      page,
      pageSize,
      hasMore: false,
      notes: options.search ? await options.search(keyword, sort) : [],
    }),
  );
  const getNote = vi.fn(async (noteId: string) => {
    const note = notes.get(noteId);
    if (!note) throw new GuideError('NOT_FOUND', `测试缺少笔记 ${noteId}`);
    return note;
  });
  const defaultCompleteJson = vi.fn(async (_prompt: string): Promise<unknown> => validPlanOutput());
  const llm: LlmClient | null =
    options.llm === undefined ? { completeJson: defaultCompleteJson } : options.llm;
  const sessionStatus = {
    configured: true,
    hasA1: true,
    hasWebSession: true,
    source: 'file' as const,
    updatedAt: null,
  };
  const session = {
    init: async () => {},
    getCookie: () => TEST_COOKIE,
    status: () => sessionStatus,
    setCookie: async () => sessionStatus,
    clear: async () => sessionStatus,
  } as unknown as SessionStore;
  const drafts = {
    save: async (_pack: unknown, _images: unknown) => {},
    read: async () => {
      throw new Error('not used');
    },
    zip: async () => new Uint8Array(),
    delete: async () => {},
  } as unknown as DraftStore;
  const client = {
    hasSession: () => options.hasSession ?? true,
    search: searchImpl,
    getNote,
  } as unknown as XhsApiClient;
  const service = new GuideService({
    config: loadConfig({}),
    session,
    client,
    drafts,
    llm,
    fetchImpl: (async () => {
      throw new Error('autoPlan 测试不应发起真实网络请求');
    }) as unknown as typeof fetch,
  });
  return { service, searchImpl, getNote, defaultCompleteJson };
}

describe('GuideService.autoPlan — 检索与选择', () => {
  it('根据城市、天数与指令生成查询，并用最新/最热组合覆盖路线、美食、景点和规划', async () => {
    const note = noteAt(1);
    const { service, searchImpl, defaultCompleteJson } = makeAutoService({
      notes: [note],
      search: () => [note],
    });

    const result = await service.autoPlan({
      ...AUTO_REQUEST,
      instruction: ' 少走路，多拍江景 ',
    });

    expect(result.queries).toEqual([
      '重庆 3天 路线',
      '重庆 美食 推荐',
      '重庆 景点 攻略',
      '重庆 交通 住宿 避坑',
      '重庆 少走路，多拍江景',
    ]);
    expect(searchImpl.mock.calls.map((call) => call[1])).toEqual([
      'latest',
      'popular',
      'popular',
      'latest',
      'popular',
    ]);
    expect(searchImpl.mock.calls.every((call) => call[2] === 1 && call[3] === 10)).toBe(true);
    expect(defaultCompleteJson.mock.calls[0]?.[0]).toContain(
      '用户补充要求（优先满足）：少走路，多拍江景',
    );
  });

  it('没有额外指令时只执行四组基础查询', async () => {
    const note = noteAt(1);
    const { service, searchImpl } = makeAutoService({
      notes: [note],
      search: () => [note],
    });

    const result = await service.autoPlan(AUTO_REQUEST);

    expect(result.queries).toHaveLength(4);
    expect(searchImpl).toHaveBeenCalledTimes(4);
    expect(result.queries.some((query) => query.includes('少走路'))).toBe(false);
  });

  it('去重跨查询笔记、保留互动数更高的一份，并把选中笔记的 token 传给详情读取', async () => {
    const lowStats = noteAt(1, {
      stats: { liked: 10, collected: 1, commented: 0, shared: 0 },
    });
    const highStats = noteAt(1, {
      stats: { liked: 900, collected: 300, commented: 50, shared: 10 },
    });
    const stored = noteAt(1);
    const { service, getNote } = makeAutoService({
      notes: [stored],
      search: (keyword) => (keyword.includes('美食') ? [highStats] : [lowStats]),
    });

    const result = await service.autoPlan(AUTO_REQUEST);

    expect(result.candidatesScanned).toBe(1);
    expect(result.selectedNotes).toHaveLength(1);
    expect(result.selectedNotes[0]?.noteId).toBe(stored.noteId);
    expect(result.selectedNotes[0]?.stats.liked).toBe(900);
    expect(getNote).toHaveBeenCalledTimes(1);
    expect(getNote).toHaveBeenCalledWith(stored.noteId, 'tok-1', 'pc_search');
  });

  it('为路线、美食、规划、景点分配配额，最多选 10 篇且不重复', async () => {
    const ranges = [
      { marker: '路线', first: 1, last: 10 },
      { marker: '美食', first: 11, last: 20 },
      { marker: '景点', first: 21, last: 30 },
      { marker: '交通', first: 31, last: 40 },
    ];
    const allNotes = Array.from({ length: 40 }, (_, index) => noteAt(index + 1));
    const rangeFor = (keyword: string) => ranges.find((range) => keyword.includes(range.marker));
    const { service, getNote, searchImpl } = makeAutoService({
      notes: allNotes,
      search: (keyword) => {
        const range = rangeFor(keyword);
        if (!range) return [];
        return allNotes.filter((note) => {
          const number = Number.parseInt(note.noteId.slice(-2), 16);
          return number >= range.first && number <= range.last;
        });
      },
    });

    const result = await service.autoPlan(AUTO_REQUEST);
    const selectedNumbers = result.selectedNotes.map((note) =>
      Number.parseInt(note.noteId.slice(-2), 16),
    );

    expect(searchImpl).toHaveBeenCalledTimes(4);
    expect(result.candidatesScanned).toBe(40);
    expect(result.selectedNotes).toHaveLength(10);
    expect(new Set(result.selectedNotes.map((note) => note.noteId)).size).toBe(10);
    expect(selectedNumbers.slice(0, 3).every((number) => number >= 1 && number <= 10)).toBe(true);
    expect(selectedNumbers.slice(3, 6).every((number) => number >= 11 && number <= 20)).toBe(true);
    expect(selectedNumbers.slice(6, 8).every((number) => number >= 31 && number <= 40)).toBe(true);
    expect(selectedNumbers.slice(8, 10).every((number) => number >= 21 && number <= 30)).toBe(true);
    expect(getNote).toHaveBeenCalledTimes(10);
  });

  it('至少三篇命中城市名时，排除与目的地无关的高互动候选', async () => {
    const cityNotes = [noteAt(1), noteAt(2), noteAt(3)];
    const unrelated = noteAt(9, {
      title: '成都周末吃玩',
      desc: '成都路线与美食',
      tags: ['成都', '美食'],
      stats: { liked: 999_999, collected: 500_000, commented: 1, shared: 1 },
    });
    const { service } = makeAutoService({
      notes: [...cityNotes, unrelated],
      search: (keyword) => (keyword.includes('路线') ? [...cityNotes, unrelated] : []),
    });

    const result = await service.autoPlan(AUTO_REQUEST);

    expect(result.candidatesScanned).toBe(4);
    expect(result.selectedNotes.map((note) => note.noteId).sort()).toEqual(
      cityNotes.map((note) => note.noteId).sort(),
    );
  });

  it('命中城市名的候选不足三篇时，允许其他候选参与选择而不是直接返回空结果', async () => {
    const cityNote = noteAt(1);
    const fallback = noteAt(9, { title: '山城周末路线', desc: '山城美食与交通' });
    const { service } = makeAutoService({
      notes: [cityNote, fallback],
      search: (keyword) => (keyword.includes('路线') ? [cityNote, fallback] : []),
    });

    const result = await service.autoPlan(AUTO_REQUEST);

    expect(result.candidatesScanned).toBe(2);
    expect(result.selectedNotes.map((note) => note.noteId)).toContain(fallback.noteId);
  });

  it('部分查询失败时跳过该组并给出 warning，仍能完成自动攻略', async () => {
    const note = noteAt(1);
    const { service, defaultCompleteJson } = makeAutoService({
      notes: [note],
      search: (keyword) => {
        if (keyword.includes('路线')) throw new GuideError('UPSTREAM', '第一组搜索失败');
        return [note];
      },
    });

    const result = await service.autoPlan(AUTO_REQUEST);

    expect(result.selectedNotes).toHaveLength(1);
    expect(result.warnings.some((warning) => warning.includes('搜索“重庆 3天 路线”失败，已跳过该组结果。'))).toBe(
      true,
    );
    expect(defaultCompleteJson).toHaveBeenCalledTimes(1);
  });

  it('全部查询失败时抛出最后一个可分类错误，不调用规划模型', async () => {
    const { service, searchImpl, defaultCompleteJson } = makeAutoService({
      search: () => {
        throw new GuideError('NETWORK', '网关网络不可用');
      },
    });

    const error = await catchGuideErrorAsync(() => service.autoPlan(AUTO_REQUEST));

    expect(error.code).toBe('NETWORK');
    expect(error.message).toBe('网关网络不可用');
    expect(searchImpl).toHaveBeenCalledTimes(4);
    expect(defaultCompleteJson).not.toHaveBeenCalled();
  });

  it.each(['UNAUTHENTICATED', 'RISK_CONTROL'] as const)(
    '检索遇到 %s 时立即中止，不再继续查询',
    async (code) => {
      const { service, searchImpl, defaultCompleteJson } = makeAutoService({
        search: () => {
          throw new GuideError(code, '需要登录或停止访问');
        },
      });

      const error = await catchGuideErrorAsync(() => service.autoPlan(AUTO_REQUEST));

      expect(error.code).toBe(code);
      expect(searchImpl).toHaveBeenCalledTimes(1);
      expect(defaultCompleteJson).not.toHaveBeenCalled();
    },
  );

  it('所有查询成功但没有候选时返回 NOT_FOUND，不生成空攻略', async () => {
    const { service, defaultCompleteJson } = makeAutoService({ search: () => [] });

    const error = await catchGuideErrorAsync(() => service.autoPlan(AUTO_REQUEST));

    expect(error.code).toBe('NOT_FOUND');
    expect(defaultCompleteJson).not.toHaveBeenCalled();
  });
});

describe('GuideService.autoPlan — 前置条件', () => {
  it('未配置模型时在发出搜索前返回 LLM_NOT_CONFIGURED', async () => {
    const { service, searchImpl } = makeAutoService({ llm: null, search: () => [noteAt(1)] });

    const error = await catchGuideErrorAsync(() => service.autoPlan(AUTO_REQUEST));

    expect(error.code).toBe('LLM_NOT_CONFIGURED');
    expect(searchImpl).not.toHaveBeenCalled();
  });

  it('没有小红书登录态时在发出搜索前返回 UNAUTHENTICATED', async () => {
    const { service, searchImpl } = makeAutoService({
      hasSession: false,
      search: () => [noteAt(1)],
    });

    const error = await catchGuideErrorAsync(() => service.autoPlan(AUTO_REQUEST));

    expect(error.code).toBe('UNAUTHENTICATED');
    expect(searchImpl).not.toHaveBeenCalled();
  });
});
