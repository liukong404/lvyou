import { describe, expect, it } from 'vitest';
import {
  buildMergedSnapshot,
  loadLocalGraphState,
  saveLocalGraphState,
  validateLocalGraphDraft,
} from '../src/services/graph-local';
import type {
  GraphBaseIndex,
  LocalArticleRecord,
  LocalGraphDraft,
} from '../src/services/graph-local';
import type { GraphRoute, GraphSnapshot } from '../src/services/graph-search';
import { MemoryKeyValueStorage } from '../src/local-agent/storage';

const baseRoute: GraphRoute = {
  id: 'route:a1:day1',
  name: '基础路线',
  day: 1,
  city: '重庆',
  articleId: 'a1',
  articleTitle: '基础路线',
  articleUrl: 'https://www.xiaohongshu.com/explore/a1',
  note: null,
  unresolvedStops: null,
  stops: [
    {
      order: 1,
      id: 'area:重庆:解放碑',
      name: '解放碑',
      type: 'area',
      kinds: [],
      arrive: null,
      transit: null,
      note: null,
      highlights: [],
      foodsHere: [],
      consensus: 1,
    },
    {
      order: 2,
      id: 'spot:重庆:洪崖洞',
      name: '洪崖洞',
      type: 'spot',
      kinds: ['night_view'],
      arrive: null,
      transit: null,
      note: null,
      highlights: ['夜景'],
      foodsHere: [],
      consensus: 1,
    },
  ],
  foods: [
    {
      id: 'food:重庆:火锅',
      name: '火锅',
      branch: null,
      role: null,
      kinds: ['hotpot'],
      areas: ['解放碑'],
      reason: '原文 Day1 吃什么',
      inRouteArea: true,
      dayPanel: 1,
      recNote: '必吃',
      priority: 0,
    },
  ],
  consensus: 1,
  transitMinutes: 0,
  addedAt: '2026-01-01T00:00:00.000Z',
};

const baseIndex: GraphBaseIndex = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  articles: [
    {
      id: 'a1',
      noteId: 'a1',
      title: '基础路线',
      url: 'https://www.xiaohongshu.com/explore/a1',
      city: '重庆',
      routeCount: 1,
    },
  ],
  entities: [
    { id: 'city:重庆', type: 'city', name: '重庆', city: null, district: null, kinds: [], aliases: [] },
    { id: 'area:重庆:解放碑', type: 'area', name: '解放碑', city: '重庆', district: null, kinds: [], aliases: [] },
    { id: 'spot:重庆:洪崖洞', type: 'spot', name: '洪崖洞', city: '重庆', district: null, kinds: ['night_view'], aliases: [] },
    { id: 'food:重庆:火锅', type: 'food', name: '火锅', city: '重庆', district: null, kinds: ['hotpot'], aliases: [], branch: null, role: null, brand: null },
    { id: 'food:重庆:小面', type: 'food', name: '小面', city: '重庆', district: null, kinds: [], aliases: [], branch: null, role: null, brand: null },
  ],
  hierarchy: [
    { child: 'area:重庆:解放碑', parent: 'city:重庆' },
    { child: 'spot:重庆:洪崖洞', parent: 'area:重庆:解放碑' },
    { child: 'food:重庆:火锅', parent: 'area:重庆:解放碑' },
    { child: 'food:重庆:小面', parent: 'area:重庆:解放碑' },
  ],
  claims: [{ ref: 'spot:重庆:洪崖洞', value: '夜景' }],
};

const baseSnapshot: GraphSnapshot = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  stats: { articles: 1, images: 0, nodes: 7, edges: 6, claims: 1 },
  cities: [{ name: '重庆', routeCount: 1, articleCount: 1 }],
  routes: { 重庆: [baseRoute] },
  baseAreas: { 重庆: [] },
};

function makeDraft(): LocalGraphDraft {
  return {
    article: {
      id: 'note2',
      sourceType: 'user_link',
      title: '十八梯散步',
      city: '重庆',
      noteId: 'note2',
      url: 'https://www.xiaohongshu.com/explore/note2',
      capturedAt: '2027-01-01',
    },
    images: [],
    entities: [
      { id: 'spot:重庆:十八梯', type: 'spot', name: '十八梯', city: '重庆', kinds: ['heritage_street'] },
      { id: 'food:重庆:酸辣粉@解放碑店', type: 'food', name: '酸辣粉', city: '重庆', branch: '解放碑店' },
    ],
    hierarchy: [
      { child: 'spot:重庆:十八梯', parent: 'area:重庆:解放碑', relation: 'IN_AREA' },
      { child: 'food:重庆:酸辣粉@解放碑店', parent: 'area:重庆:解放碑', relation: 'IN_AREA' },
    ],
    routes: [
      {
        id: 'day1',
        day: 1,
        name: '十八梯暴走',
        stops: [
          { ref: 'area:重庆:解放碑', order: 1 },
          { ref: 'spot:重庆:十八梯', order: 2, transit: { mode: 'walk', minutes: 12 } },
        ],
      },
    ],
    recommendations: [
      { ref: 'food:重庆:酸辣粉@解放碑店', dayPanel: 1, note: '来一碗' },
    ],
    relations: [],
    claims: [{ ref: 'spot:重庆:十八梯', field: 'tip', value: '台阶多' }],
  };
}

describe('本地图库草稿校验', () => {
  it('接受复用已有实体并新增本地实体的完整草稿', () => {
    const normalized = validateLocalGraphDraft(makeDraft(), {
      baseIndex,
      localArticles: [],
    });
    expect(normalized.article.id).toBe('note2');
    expect(normalized.entities.map((entity) => entity.id)).toContain('spot:重庆:十八梯');
    expect(normalized.routes[0]?.stops).toHaveLength(2);
  });

  it('拒绝引用不存在站点与重复实体', () => {
    const badStop = makeDraft();
    badStop.routes[0]!.stops[1]!.ref = 'spot:重庆:不存在';
    expect(() => validateLocalGraphDraft(badStop, { baseIndex, localArticles: [] })).toThrow(
      /不存在的实体/,
    );

    const duplicate = makeDraft();
    duplicate.entities.push({ id: 'spot:重庆:洪崖洞', type: 'spot', name: '洪崖洞', city: '重庆' });
    expect(() => validateLocalGraphDraft(duplicate, { baseIndex, localArticles: [] })).toThrow(
      /实体 id 冲突/,
    );
  });

  it('拒绝不存在的证据图片与已入库笔记', () => {
    const badEvidence = makeDraft();
    badEvidence.claims[0]!.evidence = { image: 9 };
    expect(() =>
      validateLocalGraphDraft(badEvidence, { baseIndex, localArticles: [] }),
    ).toThrow(/不存在的图片序号/);

    const duplicateNote = makeDraft();
    duplicateNote.article.noteId = 'a1';
    expect(() =>
      validateLocalGraphDraft(duplicateNote, { baseIndex, localArticles: [] }),
    ).toThrow(/已经入库/);
  });
});

describe('本地图库快照重建', () => {
  it('叠加新文章并重建城市、路线、美食与共识，且不修改随包快照', () => {
    const record: LocalArticleRecord = {
      draft: validateLocalGraphDraft(makeDraft(), { baseIndex, localArticles: [] }),
      addedAt: '2027-01-01T03:00:00.000Z',
    };
    const merged = buildMergedSnapshot(baseSnapshot, baseIndex, [record]);
    expect(merged.routes.重庆).toHaveLength(2);
    expect(merged.cities.find((city) => city.name === '重庆')).toMatchObject({
      routeCount: 2,
      articleCount: 2,
    });
    const added = merged.routes.重庆!.find((route) => route.articleId === 'note2')!;
    expect(added.name).toBe('十八梯暴走');
    expect(added.stops[0]?.foodsHere.map((food) => food.name)).toEqual(
      expect.arrayContaining(['火锅', '小面', '酸辣粉']),
    );
    expect(added.foods.map((food) => food.name)).toEqual(
      expect.arrayContaining(['酸辣粉', '火锅', '小面']),
    );
    expect(added.foods.find((food) => food.name === '酸辣粉')).toMatchObject({
      branch: '解放碑店',
      recNote: '来一碗',
      inRouteArea: true,
      priority: 0,
    });
    expect(merged.generatedAt).toBe('2027-01-01T03:00:00.000Z');
    expect(merged.routes.重庆!.find((route) => route.id === added.id)?.addedAt).toBe(
      '2027-01-01T03:00:00.000Z',
    );
    expect(merged.stats.routes).toBe(2);
    expect(merged.baseAreas.重庆?.find((area) => area.name === '解放碑')?.foodCount).toBeGreaterThanOrEqual(3);
    // 原快照不被污染
    expect(baseSnapshot.routes.重庆).toHaveLength(1);
    expect(baseSnapshot.routes.重庆![0]!.consensus).toBe(1);
  });

  it('在缺少 Array.prototype.at 的旧运行时也能重建快照', () => {
    const record: LocalArticleRecord = {
      draft: validateLocalGraphDraft(makeDraft(), { baseIndex, localArticles: [] }),
      addedAt: '2027-01-01T03:00:00.000Z',
    };
    const arrayPrototype = Array.prototype as unknown as Record<string, unknown>;
    const originalAt = arrayPrototype.at;
    delete arrayPrototype.at;
    try {
      const merged = buildMergedSnapshot(baseSnapshot, baseIndex, [record]);
      expect(merged.generatedAt).toBe('2027-01-01T03:00:00.000Z');
    } finally {
      arrayPrototype.at = originalAt;
    }
  });
});

describe('本地图库持久化', () => {
  it('保存后可恢复草稿，损坏数据回退为空状态', () => {
    const storage = new MemoryKeyValueStorage();
    const record: LocalArticleRecord = {
      draft: validateLocalGraphDraft(makeDraft(), { baseIndex, localArticles: [] }),
      addedAt: '2027-01-01T03:00:00.000Z',
    };
    saveLocalGraphState({ version: 1, articles: [record] }, { storage });
    expect(loadLocalGraphState({ storage }).articles).toHaveLength(1);

    storage.set('lvyou.graph.local-articles.v1', '{bad json');
    expect(loadLocalGraphState({ storage }).articles).toEqual([]);
  });
});
