import { describe, expect, it, vi } from 'vitest';
import { hasCityAdminCode, validateTripPack } from '@lvyou/core';
import type { TripPack } from '@lvyou/core';
import type { XhsApiClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import type { LlmClient } from '../src/llm.js';
import { GuideService } from '../src/service.js';
import type { BuildPackRequest } from '../src/service.js';
import type { DraftStore, SessionStore } from '../src/store.js';
import {
  catchGuideErrorAsync,
  makeNote,
  NOTE_ID,
  TEST_COOKIE,
  TRIP_ULID,
} from './helpers.js';

function validPlanOutput(): unknown {
  return {
    title: '重庆 3 天 2 夜',
    summary: '渝中步行 + 南岸江景。',
    pois: [
      { name: '解放碑', cat: 'spot', sourceRefs: ['n1'], tags: ['地标'] },
      { name: '洪崖洞', cat: 'spot', sourceRefs: ['n1'] },
      { name: '八一好吃街', cat: 'food', sourceRefs: ['n1'] },
    ],
    days: [
      {
        index: 1,
        items: [
          {
            poiName: '解放碑',
            time: '09:30',
            transit: { mode: 'walk', minutes: 10, note: null },
            sourceRefs: ['n1'],
          },
        ],
      },
      {
        index: 2,
        items: [{ poiName: '洪崖洞', time: '19:00', transit: null, sourceRefs: ['n1'] }],
      },
      {
        index: 3,
        items: [{ poiName: '八一好吃街', time: '12:00', transit: null, sourceRefs: ['n1'] }],
      },
    ],
    foods: [
      {
        name: '火锅',
        poiName: '八一好吃街',
        dishes: ['毛肚'],
        price: null,
        review: '本地人常去',
        sourceRefs: ['n1'],
      },
    ],
    guides: [
      { section: '路线总览', blocks: [{ type: 'text', content: '第一天渝中，第二天南岸，第三天美食。' }] },
    ],
    warnings: ['门票价格以现场为准'],
  };
}

function makeService(llm: LlmClient | null) {
  const note = makeNote({
    noteId: NOTE_ID,
    title: '重庆三日路线',
    xsecToken: 'tok-note',
    xsecSource: 'pc_search',
    url: `https://www.xiaohongshu.com/explore/${NOTE_ID}?xsec_token=tok-note&xsec_source=pc_search`,
  });
  const saved: { pack: TripPack | null; images: Record<string, Uint8Array> } = {
    pack: null,
    images: {},
  };
  const clientGetNote = vi.fn(async (noteId: string) => {
    if (noteId !== NOTE_ID) throw new Error(`unexpected noteId: ${noteId}`);
    return note;
  });
  const client = {
    getNote: clientGetNote,
    search: vi.fn(),
    verifySession: vi.fn(async () => ({ ok: true as const })),
  } as unknown as XhsApiClient;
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
    save: async (pack: TripPack, images: Record<string, Uint8Array>) => {
      saved.pack = pack;
      saved.images = images;
    },
    read: async () => {
      throw new Error('not used');
    },
    zip: async () => new Uint8Array(),
    delete: async () => {},
  } as unknown as DraftStore;
  const service = new GuideService({
    config: loadConfig({}),
    session,
    client,
    drafts,
    llm,
    fetchImpl: (async () => {
      throw new Error('测试不应发起真实网络请求');
    }) as unknown as typeof fetch,
  });
  return { service, saved, clientGetNote, note };
}

function makeRequest(overrides: Partial<BuildPackRequest> = {}): BuildPackRequest {
  return {
    cityAdminCode: '500000',
    startDate: '2027-01-01',
    endDate: '2027-01-03',
    notes: [{ noteId: NOTE_ID, xsecToken: 'tok-note' }],
    includeImages: false,
    tripId: TRIP_ULID,
    ...overrides,
  };
}

describe('GuideService.buildPack — AI 路径', () => {
  it('用 LLM 返回的 plan 组装、校验并写入草稿', async () => {
    const completeJson = vi.fn(async (_prompt: string) => validPlanOutput());
    const { service, saved, clientGetNote, note } = makeService({ completeJson });
    const result = await service.buildPack(makeRequest());

    expect(result.mode).toBe('ai');
    expect(completeJson).toHaveBeenCalledTimes(1);
    const prompt = completeJson.mock.calls[0]?.[0] ?? '';
    expect(prompt).toContain('小红书笔记素材');
    expect(prompt).toContain('目的地：重庆');
    expect(prompt).toContain(note.title);
    expect(prompt).toContain('[n1]');
    expect(clientGetNote).toHaveBeenCalledTimes(1);
    expect(clientGetNote).toHaveBeenCalledWith(NOTE_ID, 'tok-note', 'pc_search');

    expect(result.pack.trip.id).toBe(`trip-${TRIP_ULID}`);
    expect(result.draftId).toBe(result.pack.trip.id);
    expect(result.pack.trip.title).toBe('重庆 3 天 2 夜');
    expect(result.pack.trip.startDate).toBe('2027-01-01');
    expect(result.pack.trip.endDate).toBe('2027-01-03');
    expect(result.pack.pois.map((poi) => poi.name)).toEqual(['解放碑', '洪崖洞', '八一好吃街']);
    expect(result.pack.days.map((day) => day.index)).toEqual([1, 2, 3]);
    expect(result.pack.foods).toHaveLength(1);
    expect(result.pack.meta.generatedBy).toBe('agent');
    expect(result.pack.sources).toHaveLength(1);
    expect(result.pack.sources[0]?.ref).toBe(note.url);
    expect(result.pack.sources[0]?.files).toEqual([]);
    expect(result.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(validateTripPack(result.pack, { cityExists: hasCityAdminCode }).ok).toBe(true);

    expect(result.imagePaths).toEqual([]);
    expect(result.warnings).toContain('本次未下载来源图片，草稿仅包含文字与链接。');
    expect(result.warnings.some((item) => item.includes('地点坐标为待补充状态'))).toBe(true);
    expect(result.warnings).toContain('门票价格以现场为准');

    expect(saved.pack).not.toBeNull();
    expect(saved.pack?.trip.id).toBe(result.draftId);
    expect(saved.images).toEqual({});
  });

  it('首次输出 schema 不合法时触发一次修复并成功', async () => {
    let callCount = 0;
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => {
      callCount += 1;
      return callCount === 1
        ? { title: '坏计划', pois: '不是数组' }
        : validPlanOutput();
    });
    const { service } = makeService({ completeJson });
    const result = await service.buildPack(makeRequest());

    expect(result.mode).toBe('ai');
    expect(completeJson).toHaveBeenCalledTimes(2);
    const repairPrompt = completeJson.mock.calls[1]?.[0] ?? '';
    expect(repairPrompt).toContain('你上一次输出的攻略 JSON 不符合约定');
    expect(repairPrompt).toContain('校验错误');
    expect(repairPrompt).toContain('pois');
    expect(repairPrompt).toContain('坏计划');
    expect(result.pack.pois).toHaveLength(3);
    expect(result.pack.days).toHaveLength(3);
  });

  it('修复后仍不合法时抛出 LLM_OUTPUT_INVALID，且最多调用两次 LLM', async () => {
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => ({
      title: '坏计划',
      pois: '不是数组',
    }));
    const { service } = makeService({ completeJson });
    const error = await catchGuideErrorAsync(() => service.buildPack(makeRequest()));
    expect(error.code).toBe('LLM_OUTPUT_INVALID');
    expect(completeJson).toHaveBeenCalledTimes(2);
  });
});

describe('GuideService.buildPack — material 路径', () => {
  it('未配置 LLM 时生成素材草稿，Trip Pack 仍然合法', async () => {
    const { service, saved, clientGetNote } = makeService(null);
    const result = await service.buildPack(makeRequest());

    expect(result.mode).toBe('material');
    expect(result.pack.trip.id).toBe(`trip-${TRIP_ULID}`);
    expect(result.pack.trip.title).toBe('重庆攻略素材草稿');
    expect(result.pack.pois).toEqual([]);
    expect(result.pack.days).toEqual([]);
    expect(result.pack.foods).toEqual([]);
    const sections = result.pack.guide.map((section) => section.section);
    expect(sections).toContain('已选小红书素材');
    expect(sections).toContain('出发前核实');
    expect(result.warnings.some((item) => item.includes('未配置 AI 模型'))).toBe(true);
    expect(result.warnings.some((item) => item.includes('尚未配置 AI 模型'))).toBe(true);

    expect(validateTripPack(result.pack, { cityExists: hasCityAdminCode }).ok).toBe(true);
    expect(saved.pack?.trip.id).toBe(`trip-${TRIP_ULID}`);
    expect(clientGetNote).toHaveBeenCalledTimes(1);
  });
});

function revisionPack(): TripPack {
  return {
    schemaVersion: 1,
    revision: 4,
    trip: {
      id: `trip-${TRIP_ULID}`,
      title: '重庆一日',
      startDate: '2027-01-01',
      endDate: '2027-01-01',
      status: 'completed',
    },
    city: {
      adminCode: '500000',
      name: '重庆',
      province: '重庆市',
      center: [106.5516, 29.563],
    },
    pois: [
      {
        id: 'p1',
        name: '解放碑',
        cat: 'spot',
        district: '渝中区',
        geo: 'unknown',
        lng: null,
        lat: null,
        ticket: null,
        hours: null,
        intro: '原简介',
        tips: null,
        photo: 'images/original.png',
        tags: [],
        sourceId: 's1',
      },
    ],
    days: [{ index: 1, items: [{ poiId: 'p1', time: '09:00', transit: null }] }],
    foods: [],
    guide: [{ section: '路线总览', blocks: [{ type: 'text', content: '第一天渝中。' }] }],
    sources: [
      {
        id: 's1',
        type: 'link',
        ref: 'https://example.com/note',
        author: '作者',
        capturedAt: '2027-01-01',
        files: ['images/original.png'],
      },
    ],
    meta: { generatedBy: 'agent', generatedAt: '2027-01-01', license: 'personal-use' },
  };
}

describe('GuideService.revisePack — AI 修改提案', () => {
  it('只返回并校验收到的提案，不写草稿存储，且保留身份、状态、城市、revision 与图片关联', async () => {
    const original = revisionPack();
    const proposal = revisionPack();
    proposal.trip.title = '重庆轻松半日';
    proposal.trip.status = 'planning';
    proposal.revision = 99;
    proposal.city = {
      adminCode: '110000',
      name: '北京',
      province: '北京市',
      center: [116.4074, 39.9042],
    };
    proposal.meta = { generatedBy: 'app', generatedAt: '2027-02-01', license: 'self-use' };
    proposal.pois[0]!.intro = '模型更新后的简介';
    proposal.pois[0]!.photo = 'images/changed.png';
    proposal.sources[0]!.files = ['images/changed.png'];
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => proposal);
    const { service, saved } = makeService({ completeJson });

    const result = await service.revisePack(original, '把标题改轻松一点，简介写得更短');

    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(completeJson.mock.calls[0]?.[0]).toContain('把标题改轻松一点，简介写得更短');
    expect(result.pack.trip).toMatchObject({
      id: original.trip.id,
      title: '重庆轻松半日',
      status: 'completed',
    });
    expect(result.pack.city).toEqual(original.city);
    expect(result.pack.revision).toBe(4);
    expect(result.pack.meta).toEqual(original.meta);
    expect(result.pack.pois[0]).toMatchObject({
      intro: '模型更新后的简介',
      photo: 'images/original.png',
    });
    expect(result.pack.sources[0]?.files).toEqual(['images/original.png']);
    expect(result.warnings.join('')).toContain('只是提案');
    expect(saved.pack).toBeNull();
    expect(validateTripPack(result.pack, { cityExists: hasCityAdminCode }).ok).toBe(true);
  });

  it('首次返回结构不合法时触发一次修复并成功', async () => {
    let callCount = 0;
    const invalid = revisionPack();
    invalid.days[0]!.items[0]!.poiId = 'missing-poi';
    const valid = revisionPack();
    valid.trip.title = '修复后的标题';
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => {
      callCount += 1;
      return callCount === 1 ? invalid : valid;
    });
    const { service, saved } = makeService({ completeJson });

    const result = await service.revisePack(revisionPack(), '顺便改一下标题');

    expect(completeJson).toHaveBeenCalledTimes(2);
    expect(completeJson.mock.calls[1]?.[0]).toContain('DAY_POI_MISSING');
    expect(result.pack.trip.title).toBe('修复后的标题');
    expect(saved.pack).toBeNull();
  });

  it('修复后仍不合法时抛出 LLM_OUTPUT_INVALID，且不写入草稿', async () => {
    const invalid = revisionPack();
    invalid.days[0]!.items[0]!.poiId = 'missing-poi';
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => invalid);
    const { service, saved } = makeService({ completeJson });

    const error = await catchGuideErrorAsync(() => service.revisePack(revisionPack(), '改路线'));

    expect(error.code).toBe('LLM_OUTPUT_INVALID');
    expect(completeJson).toHaveBeenCalledTimes(2);
    expect(saved.pack).toBeNull();
  });

  it('当前攻略不合法时拒绝交给模型，未配置模型或指令为空时明确报错', async () => {
    const completeJson = vi.fn(async (_prompt: string): Promise<unknown> => revisionPack());
    const { service } = makeService({ completeJson });
    const invalid = revisionPack();
    invalid.trip.title = '';

    expect((await catchGuideErrorAsync(() => service.revisePack(invalid, '改标题'))).code).toBe('PACK_INVALID');
    expect((await catchGuideErrorAsync(() => service.revisePack(revisionPack(), '  '))).code).toBe('BAD_REQUEST');
    expect(completeJson).not.toHaveBeenCalled();

    const noModel = makeService(null);
    expect((await catchGuideErrorAsync(() => noModel.service.revisePack(revisionPack(), '改标题'))).code).toBe(
      'LLM_NOT_CONFIGURED',
    );
  });
});
