import { describe, expect, it } from 'vitest';
import { validateTripPack } from '../src/index.js';
import type { TripPackValidationResult, ValidateTripPackOptions } from '../src/index.js';
import { VALID_IMAGES, makeValidInput } from './fixtures.js';

const STRICT_OPTIONS: ValidateTripPackOptions = {
  cityExists: () => true,
  imageExists: (path) => VALID_IMAGES.includes(path),
};

function codes(result: TripPackValidationResult): string[] {
  return result.issues.map((issue) => issue.code);
}

function expectValid(input: unknown): void {
  const result = validateTripPack(input, STRICT_OPTIONS);
  expect(result.issues, JSON.stringify(result.issues)).toEqual([]);
  expect(result.ok).toBe(true);
}

describe('validateTripPack — 合法包', () => {
  it('严格校验（城市字典 + 图片清单）下无任何 error/warning', () => {
    expectValid(makeValidInput());
  });

  it('返回规范化后的 pack 与统计摘要', () => {
    const result = validateTripPack(makeValidInput(), STRICT_OPTIONS);
    expect(result.ok).toBe(true);
    expect(result.pack?.trip.title).toBe('重庆4日游');
    expect(result.pack?.pois[0]?.geo).toBe('gcj02');
    expect(result.summary).toEqual({
      city: '重庆',
      province: '重庆市',
      adminCode: '500000',
      title: '重庆4日游',
      startDate: '2026-12-30',
      endDate: '2027-01-02',
      status: 'planning',
      counts: {
        pois: 2,
        spots: 1,
        foodPois: 1,
        foods: 1,
        days: 2,
        sources: 2,
        guideSections: 1,
        referencedImages: 1,
      },
      locatedPois: 1,
      unlocatedPois: 1,
    });
  });

  it('缺省可选字段被规范化后不报错', () => {
    const input = makeValidInput();
    delete input.pois[0].district;
    delete input.pois[0].tags;
    delete input.pois[0].photo;
    delete input.pois[0].ticket;
    delete input.days[0].items[0].transit;
    delete input.foods[0].dishes;
    delete input.sources[0].files;
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.pack?.pois[0]?.district).toBeNull();
    expect(result.pack?.pois[0]?.tags).toEqual([]);
    expect(result.pack?.days[0]?.items[0]?.transit).toBeNull();
  });
});

describe('validateTripPack — 版本与结构', () => {
  it('更高版本返回 SCHEMA_VERSION_UNSUPPORTED 而不是一堆字段错误', () => {
    const input = makeValidInput();
    input.schemaVersion = 2;
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(codes(result)).toEqual(['SCHEMA_VERSION_UNSUPPORTED']);
    expect(result.issues[0]?.message).toContain('请升级');
  });

  it('更低/非法版本数字给出不支持提示', () => {
    const zero = makeValidInput();
    zero.schemaVersion = 0;
    expect(codes(validateTripPack(zero))).toEqual(['SCHEMA_VERSION_UNSUPPORTED']);

    const text = makeValidInput();
    text.schemaVersion = '1';
    expect(codes(validateTripPack(text))[0]).toBe('SCHEMA_INVALID');
  });

  it('非对象输入返回 SCHEMA_INVALID', () => {
    for (const bad of [null, undefined, [], 'pack', 42]) {
      const result = validateTripPack(bad);
      expect(result.ok).toBe(false);
      expect(codes(result)).toEqual(['SCHEMA_INVALID']);
    }
  });

  it('zod 错误映射为带字段路径的 SCHEMA_INVALID', () => {
    const input = makeValidInput();
    input.pois[1].lng = 106.5; // geo=unknown 却填了坐标
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.issues.every((issue) => issue.code === 'SCHEMA_INVALID')).toBe(true);
    expect(result.issues.some((issue) => issue.path.startsWith('pois[1]'))).toBe(true);
    expect(result.pack).toBeUndefined();
    expect(result.summary).toBeUndefined();
  });

  it('未知字段映射为可读的中文错误', () => {
    const input = makeValidInput();
    input.extra = { foo: 1 };
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.issues[0]?.message).toContain('extra');
    expect(result.issues[0]?.message).toContain('未定义');
  });
});

describe('validateTripPack — 语义规则', () => {
  it('结束日期早于开始日期报 DATE_RANGE_INVALID', () => {
    const input = makeValidInput();
    input.trip.endDate = '2026-12-29';
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(codes(result)).toContain('DATE_RANGE_INVALID');
    expect(result.ok).toBe(false);
  });

  it('POI id 重复报 POI_ID_DUPLICATE', () => {
    const input = makeValidInput();
    input.pois[1].id = 'p-hongyadong';
    // 同步修正引用，避免同时触发引用缺失，聚焦重复 id
    input.foods[0].poiId = 'p-hongyadong';
    input.days[0].items[1].poiId = 'p-hongyadong';
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(codes(result)).toContain('POI_ID_DUPLICATE');
    expect(result.ok).toBe(false);
  });

  it('来源 id 重复报 SOURCE_ID_DUPLICATE', () => {
    const input = makeValidInput();
    input.sources[1].id = 's1';
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(codes(result)).toContain('SOURCE_ID_DUPLICATE');
  });

  it('POI 来源不存在报 POI_SOURCE_MISSING', () => {
    const input = makeValidInput();
    input.pois[0].sourceId = 's9';
    const result = validateTripPack(input, STRICT_OPTIONS);
    const issue = result.issues.find((i) => i.code === 'POI_SOURCE_MISSING');
    expect(issue?.path).toBe('pois[0].sourceId');
    expect(issue?.message).toContain('s9');
  });

  it('通行来源不存在报 TRANSIT_SOURCE_MISSING', () => {
    const input = makeValidInput();
    input.days[0].items[0].transit.sourceId = 's9';
    const result = validateTripPack(input, STRICT_OPTIONS);
    const issue = result.issues.find((i) => i.code === 'TRANSIT_SOURCE_MISSING');
    expect(issue?.path).toBe('days[0].items[0].transit.sourceId');
  });

  it('美食来源不存在报 FOOD_SOURCE_MISSING', () => {
    const input = makeValidInput();
    input.foods[0].sourceId = 's9';
    expect(codes(validateTripPack(input, STRICT_OPTIONS))).toContain('FOOD_SOURCE_MISSING');
  });

  it('按天引用不存在的 POI 报 DAY_POI_MISSING', () => {
    const input = makeValidInput();
    input.days[1].items[0].poiId = 'p-nowhere';
    const issue = validateTripPack(input, STRICT_OPTIONS).issues.find((i) => i.code === 'DAY_POI_MISSING');
    expect(issue?.path).toBe('days[1].items[0].poiId');
  });

  it('美食 poiId 必须存在且 cat=food', () => {
    const missing = makeValidInput();
    missing.foods[0].poiId = 'p-nowhere';
    expect(codes(validateTripPack(missing, STRICT_OPTIONS))).toContain('FOOD_POI_MISSING');

    const notFood = makeValidInput();
    notFood.foods[0].poiId = 'p-hongyadong';
    const result = validateTripPack(notFood, STRICT_OPTIONS);
    expect(codes(result)).toContain('FOOD_POI_NOT_FOOD');
    expect(result.ok).toBe(false);
  });

  it('POI / 美食 / 来源引用的图片缺失报 IMAGE_MISSING', () => {
    const input = makeValidInput();
    input.pois[0].photo = 'images/not-exist.webp';
    input.foods[0].photo = 'images/not-exist2.webp';
    input.sources[0].files = ['images/not-exist3.webp'];
    const result = validateTripPack(input, STRICT_OPTIONS);
    const imageIssues = result.issues.filter((i) => i.code === 'IMAGE_MISSING');
    expect(imageIssues.map((i) => i.path)).toEqual([
      'pois[0].photo',
      'foods[0].photo',
      'sources[0].files[0]',
    ]);
    expect(result.ok).toBe(false);
  });

  it('days[].index 必须从 1 连续递增', () => {
    const input = makeValidInput();
    input.days = [input.days[1]]; // 只剩 index=2
    const result = validateTripPack(input, STRICT_OPTIONS);
    const issue = result.issues.find((i) => i.code === 'DAY_INDEX_NOT_CONSECUTIVE');
    expect(issue?.path).toBe('days[0].index');
    expect(issue?.message).toContain('应为 1');
  });

  it('城市代码不在字典报 CITY_UNKNOWN', () => {
    const result = validateTripPack(makeValidInput(), { ...STRICT_OPTIONS, cityExists: () => false });
    const issue = result.issues.find((i) => i.code === 'CITY_UNKNOWN');
    expect(issue?.path).toBe('city.adminCode');
    expect(result.ok).toBe(false);
  });
});

describe('validateTripPack — 外部检查缺失与业务告警', () => {
  it('不提供城市字典时跳过并告警，不影响 ok', () => {
    const result = validateTripPack(makeValidInput(), { imageExists: STRICT_OPTIONS.imageExists });
    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => [i.severity, i.code])).toEqual([['warning', 'CITY_CHECK_SKIPPED']]);
  });

  it('不提供图片清单且包内引用图片时告警 IMAGE_CHECK_SKIPPED', () => {
    const result = validateTripPack(makeValidInput(), { cityExists: () => true });
    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => i.code)).toEqual(['IMAGE_CHECK_SKIPPED']);
  });

  it('包内没有图片引用时不产生 IMAGE_CHECK_SKIPPED', () => {
    const input = makeValidInput();
    input.pois[0].photo = null;
    input.sources[0].files = [];
    delete input.foods[0].photo;
    const result = validateTripPack(input, { cityExists: () => true });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('同一天重复安排同一 POI 仅告警', () => {
    const input = makeValidInput();
    input.days[0].items.push({ poiId: 'p-hongyadong', time: null, transit: null });
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.ok).toBe(true);
    expect(result.issues.some((i) => i.severity === 'warning' && i.code === 'DAY_POI_DUPLICATE')).toBe(true);
  });

  it('同一天时间倒退仅告警，null 时间不参与排序', () => {
    const input = makeValidInput();
    input.days[0].items[1].time = '08:00';
    input.days[0].items.push({ poiId: 'p-hotpot', time: null, transit: null });
    const result = validateTripPack(input, STRICT_OPTIONS);
    const warnings = result.issues.filter((i) => i.severity === 'warning');
    expect(warnings.some((i) => i.code === 'DAY_TIME_OUT_OF_ORDER')).toBe(true);
    expect(result.ok).toBe(true);
  });

  it('无时间条目且单调递增时不告警', () => {
    const input = makeValidInput();
    input.days[0].items[0].time = null;
    input.days[0].items[1].time = null;
    const result = validateTripPack(input, STRICT_OPTIONS);
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
