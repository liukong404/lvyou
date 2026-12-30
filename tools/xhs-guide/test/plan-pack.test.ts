import { describe, expect, it } from 'vitest';
import { getCityByAdminCode, hasCityAdminCode, validateTripPack } from '@lvyou/core';
import type { CityDictionaryEntry } from '@lvyou/core';
import {
  addDaysIso,
  assembleTripPack,
  inclusiveDayCount,
  materialPlan,
  resolveDates,
  shanghaiDate,
} from '../src/pack.js';
import { guidePlanSchema } from '../src/plan.js';
import type { GuidePlan } from '../src/plan.js';
import {
  catchGuideError,
  makeNote,
  NOTE_ID,
  NOTE_ID_2,
  TRIP_ULID,
} from './helpers.js';

function chongqing(): CityDictionaryEntry {
  const city = getCityByAdminCode('500000');
  if (!city) throw new Error('城市字典缺少 500000（重庆）');
  return city;
}

function makeRichPlan(): GuidePlan {
  return guidePlanSchema.parse({
    title: '重庆 3 天 2 夜：渝中步行与南岸江景',
    summary: '按区域串联，减少折返。',
    pois: [
      {
        name: '解放碑',
        cat: 'spot',
        district: '渝中区',
        intro: '第一次出现',
        tips: '夜景',
        tags: ['地标', '地标'],
        sourceRefs: ['n1'],
      },
      { name: ' 解放碑 ', cat: 'spot', intro: '重复地点', sourceRefs: ['n2'] },
      { name: '洪崖洞', cat: 'spot', district: '渝中区', intro: '吊脚楼', sourceRefs: ['n2'] },
      { name: '八一好吃街', cat: 'food', district: '渝中区', sourceRefs: ['n1'] },
    ],
    days: [
      {
        index: 1,
        items: [
          {
            poiName: '解放碑',
            time: '09:00',
            transit: { mode: 'walk', minutes: 10, note: '从住地步行' },
            sourceRefs: ['n1'],
          },
          { poiName: '解放碑', time: '10:00', sourceRefs: ['n1'] },
          { poiName: '不存在的地方', time: '11:00', sourceRefs: ['n1'] },
          {
            poiName: '洪崖洞',
            time: '19:00',
            transit: { mode: 'taxi', minutes: 15, note: '晚间' },
            sourceRefs: ['n2'],
          },
        ],
      },
      { index: 2, items: [{ poiName: '八一好吃街', time: '12:00', sourceRefs: ['n1'] }] },
      { index: 4, items: [{ poiName: '解放碑', time: '09:00', sourceRefs: ['n1'] }] },
    ],
    foods: [
      {
        name: '火锅',
        poiName: '八一好吃街',
        dishes: ['毛肚', '毛肚', '鸭肠'],
        price: '人均 100 元',
        review: '排队久',
        sourceRefs: ['n1'],
      },
    ],
    guides: [
      { section: '路线总览', blocks: [{ type: 'text', content: '第一天渝中，第二天南岸。' }] },
      {
        section: '预约与门票',
        blocks: [{ type: 'list', content: ['洪崖洞夜间人多', '解放碑无需预约'] }],
      },
    ],
    warnings: ['笔记未说明某馆周几闭馆，出发前请核实'],
  });
}

describe('assembleTripPack', () => {
  it('组装并通过 core 校验，合并重复地点、跳过未知地点、映射来源', () => {
    const city = chongqing();
    const note1 = makeNote({
      noteId: NOTE_ID,
      title: '重庆三日路线',
      url: `https://www.xiaohongshu.com/explore/${NOTE_ID}`,
    });
    const note2 = makeNote({
      noteId: NOTE_ID_2,
      title: '渝中美食清单',
      author: { id: 'user-2', name: '美食作者', avatar: null },
      url: `https://www.xiaohongshu.com/explore/${NOTE_ID_2}`,
    });
    const notes = [
      { ref: 'n1', note: note1 },
      { ref: 'n2', note: note2 },
    ];
    const plan = makeRichPlan();

    const assembled = assembleTripPack({
      city,
      startDate: '2027-01-01',
      endDate: '2027-01-03',
      plan,
      notes,
      sourceFiles: { n1: ['images/n1-cover.jpg'] },
      today: '2027-01-01',
      tripId: TRIP_ULID,
    });
    const { pack, warnings } = assembled;

    // core 校验与规范化后的返回值
    expect(assembled.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    const validation = validateTripPack(pack, {
      cityExists: hasCityAdminCode,
      imageExists: (imagePath) => imagePath === 'images/n1-cover.jpg',
    });
    expect(validation.ok).toBe(true);
    expect(validation.issues.filter((issue) => issue.severity === 'error')).toEqual([]);

    expect(pack.schemaVersion).toBe(1);
    expect(pack.revision).toBe(1);
    expect(pack.trip).toEqual({
      id: `trip-${TRIP_ULID}`,
      title: plan.title,
      startDate: '2027-01-01',
      endDate: '2027-01-03',
      status: 'planning',
    });
    expect(pack.city).toMatchObject({ adminCode: '500000', name: '重庆', province: '重庆市' });
    expect(pack.meta).toEqual({
      generatedBy: 'agent',
      generatedAt: '2027-01-01',
      license: 'personal-use',
    });

    // 重复地点只保留第一次；标签去重；来源按 ref 映射
    expect(pack.pois.map((poi) => poi.id)).toEqual(['p1', 'p2', 'p3']);
    expect(pack.pois.map((poi) => poi.name)).toEqual(['解放碑', '洪崖洞', '八一好吃街']);
    expect(pack.pois[0]).toMatchObject({
      id: 'p1',
      name: '解放碑',
      cat: 'spot',
      district: '渝中区',
      geo: 'unknown',
      lng: null,
      lat: null,
      ticket: null,
      hours: null,
      intro: '第一次出现',
      tips: '夜景',
      photo: null,
      tags: ['地标'],
      sourceId: 's1',
    });
    expect(pack.pois[1]).toMatchObject({ id: 'p2', name: '洪崖洞', intro: '吊脚楼', sourceId: 's2' });
    expect(pack.pois[2]).toMatchObject({ id: 'p3', name: '八一好吃街', cat: 'food', sourceId: 's1' });

    // days 只引用已有 POI；同日重复与未知地点被跳过；超出日期范围的天被跳过
    expect(pack.days.map((day) => day.index)).toEqual([1, 2]);
    const poiIds = new Set(pack.pois.map((poi) => poi.id));
    for (const day of pack.days) {
      for (const item of day.items) expect(poiIds.has(item.poiId)).toBe(true);
    }
    expect(pack.days[0]!.items).toEqual([
      {
        poiId: 'p1',
        time: '09:00',
        transit: { mode: 'walk', minutes: 10, note: '从住地步行', sourceId: 's1' },
      },
      {
        poiId: 'p2',
        time: '19:00',
        transit: { mode: 'taxi', minutes: 15, note: '晚间', sourceId: 's2' },
      },
    ]);
    expect(pack.days[1]!.items).toEqual([{ poiId: 'p3', time: '12:00', transit: null }]);

    // sourceRefs 映射：n1 → s1，n2 → s2
    expect(pack.sources.map((source) => source.id)).toEqual(['s1', 's2']);
    expect(pack.sources[0]).toEqual({
      id: 's1',
      type: 'link',
      ref: note1.url,
      author: note1.author.name,
      capturedAt: '2027-01-01',
      files: ['images/n1-cover.jpg'],
    });
    expect(pack.sources[1]).toEqual({
      id: 's2',
      type: 'link',
      ref: note2.url,
      author: note2.author.name,
      capturedAt: '2027-01-01',
      files: [],
    });

    // 美食关联到 cat=food 的 POI，推荐菜去重
    expect(pack.foods).toHaveLength(1);
    expect(pack.foods[0]).toMatchObject({
      poiId: 'p3',
      name: '火锅',
      dishes: ['毛肚', '鸭肠'],
      price: '人均 100 元',
      review: '排队久',
      photo: null,
      sourceId: 's1',
    });

    // 攻略摘要、用户指南与自动生成的核实/参考笔记章节
    const sections = pack.guide.map((section) => section.section);
    expect(sections[0]).toBe('攻略摘要');
    expect(sections).toContain('路线总览');
    expect(sections).toContain('预约与门票');
    expect(sections).toContain('出发前核实');
    expect(sections).toContain('参考笔记');
    const referenceSection = pack.guide.find((section) => section.section === '参考笔记')!;
    const referenceBlock = referenceSection.blocks[0]!;
    expect(referenceBlock.type).toBe('list');
    if (referenceBlock.type === 'list') {
      expect(referenceBlock.content).toHaveLength(2);
      expect(referenceBlock.content[0]).toContain('n1');
      expect(referenceBlock.content[0]).toContain(note1.title);
      expect(referenceBlock.content[1]).toContain('n2');
    }

    expect(warnings).toContain('笔记未说明某馆周几闭馆，出发前请核实');
    expect(warnings.some((item) => item.includes('重复地点') && item.includes('解放碑'))).toBe(true);
    expect(warnings.some((item) => item.includes('不存在的地方') && item.includes('已跳过'))).toBe(true);
    expect(warnings.some((item) => item.includes('第 4 天超出行程日期范围'))).toBe(true);
    expect(new Set(warnings).size).toBe(warnings.length);
  });

  it('没有素材笔记时抛出 BAD_REQUEST', () => {
    const error = catchGuideError(() =>
      assembleTripPack({
        city: chongqing(),
        startDate: '2027-01-01',
        endDate: '2027-01-03',
        plan: makeRichPlan(),
        notes: [],
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
  });
});

describe('materialPlan', () => {
  it('只生成素材草稿，不产生 pois / days / foods，且仍可组装为合法 Trip Pack', () => {
    const city = chongqing();
    const notes = [
      {
        ref: 'n1',
        note: makeNote({
          noteId: NOTE_ID,
          title: '素材标题',
          desc: '素材正文，包含路线线索。',
          author: { id: 'user-1', name: '素材作者', avatar: null },
        }),
      },
    ];
    const plan = materialPlan('重庆', notes);

    expect(plan.title).toBe('重庆攻略素材草稿');
    expect(plan.pois).toEqual([]);
    expect(plan.days).toEqual([]);
    expect(plan.foods).toEqual([]);
    expect(plan.summary).toContain('未经 AI 整理');
    expect(plan.warnings.join('')).toContain('尚未配置 AI 模型');
    expect(plan.guides).toHaveLength(1);
    expect(plan.guides[0]!.section).toBe('已选小红书素材');
    const block = plan.guides[0]!.blocks[0]!;
    expect(block.type).toBe('list');
    if (block.type === 'list') {
      expect(block.content[0]).toContain('n1');
      expect(block.content[0]).toContain('素材标题');
      expect(block.content[0]).toContain('素材作者');
    }

    const assembled = assembleTripPack({
      city,
      startDate: '2027-01-01',
      endDate: '2027-01-02',
      plan,
      notes,
      today: '2027-01-01',
      tripId: TRIP_ULID,
    });
    expect(assembled.pack.pois).toEqual([]);
    expect(assembled.pack.days).toEqual([]);
    expect(assembled.pack.foods).toEqual([]);
    expect(assembled.pack.guide.some((section) => section.section === '已选小红书素材')).toBe(true);
    expect(assembled.pack.guide.some((section) => section.section === '出发前核实')).toBe(true);
    expect(validateTripPack(assembled.pack, { cityExists: hasCityAdminCode }).ok).toBe(true);
  });
});

describe('resolveDates', () => {
  it('完全未给日期时默认 today 起 3 天 2 夜，并标记 adjusted', () => {
    expect(resolveDates({}, 0, '2027-01-01')).toEqual({
      startDate: '2027-01-01',
      endDate: '2027-01-03',
      dayCount: 3,
      adjusted: true,
    });
  });

  it('未给日期时按计划天数给出默认结束日期', () => {
    expect(resolveDates({}, 5, '2027-01-01')).toEqual({
      startDate: '2027-01-01',
      endDate: '2027-01-05',
      dayCount: 5,
      adjusted: true,
    });
  });

  it('只给开始日期时推算结束日期', () => {
    expect(resolveDates({ startDate: '2027-02-27' }, 3, '2027-01-01')).toEqual({
      startDate: '2027-02-27',
      endDate: '2027-03-01',
      dayCount: 3,
      adjusted: true,
    });
  });

  it('只给结束日期时推算开始日期', () => {
    expect(resolveDates({ endDate: '2027-03-01' }, 3, '2027-01-01')).toEqual({
      startDate: '2027-02-27',
      endDate: '2027-03-01',
      dayCount: 3,
      adjusted: true,
    });
  });

  it('完整日期按输入使用，不标记 adjusted', () => {
    expect(resolveDates({ startDate: '2027-01-01', endDate: '2027-01-03' }, 2, '2027-01-01')).toEqual({
      startDate: '2027-01-01',
      endDate: '2027-01-03',
      dayCount: 3,
      adjusted: false,
    });
  });

  it('拒绝不存在的日期、倒置区间和超过 366 天', () => {
    expect(catchGuideError(() => resolveDates({ startDate: '2027-02-30' }, 3, '2027-01-01')).code).toBe(
      'BAD_REQUEST',
    );
    expect(
      catchGuideError(() => resolveDates({ startDate: '2027-01-01', endDate: '2026-12-31' }, 3, '2027-01-01'))
        .code,
    ).toBe('BAD_REQUEST');
    expect(
      catchGuideError(() => resolveDates({ startDate: '2027-01-01', endDate: '2028-01-02' }, 3, '2027-01-01'))
        .code,
    ).toBe('LIMIT');
  });
});

describe('日期工具', () => {
  it('addDaysIso 处理跨月、跨年、闰年与负天数', () => {
    expect(addDaysIso('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysIso('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('shanghaiDate 按 Asia/Shanghai 转换，不受 UTC 日期影响', () => {
    expect(shanghaiDate(new Date('2026-12-31T16:30:00.000Z'))).toBe('2027-01-01');
    expect(shanghaiDate(new Date('2026-12-31T15:59:59.000Z'))).toBe('2026-12-31');
  });

  it('inclusiveDayCount 包含首尾两天', () => {
    expect(inclusiveDayCount('2027-01-01', '2027-01-03')).toBe(3);
    expect(inclusiveDayCount('2028-02-28', '2028-03-01')).toBe(3);
  });
});
