import { describe, expect, it } from 'vitest';
import { isValidCalendarDate, isValidImagePath, isValidTime, tripPackSchema } from '../src/index.js';
import { makeValidInput } from './fixtures.js';

describe('tripPackSchema — 结构与默认值', () => {
  it('接受完整合法的最小包，并补齐可选字段默认值', () => {
    const input = makeValidInput();
    delete input.pois[0].ticket;
    delete input.pois[0].tags;
    delete input.pois[1].district;
    delete input.foods[0].dishes;
    delete input.sources[1].author;
    delete input.sources[1].capturedAt;
    delete input.sources[1].files;
    delete input.meta.license;

    const parsed = tripPackSchema.safeParse(input);
    // meta.license 是必填字段，删除后应失败；其他可选字段补齐默认值后再验证。
    expect(parsed.success).toBe(false);

    input.meta.license = 'self-use';
    const ok = tripPackSchema.safeParse(input);
    expect(ok.success).toBe(true);
    if (!ok.success) return;

    expect(ok.data.pois[0]?.ticket).toBeNull();
    expect(ok.data.pois[0]?.tags).toEqual([]);
    expect(ok.data.pois[1]?.district).toBeNull();
    expect(ok.data.foods[0]?.dishes).toEqual([]);
    expect(ok.data.sources[1]?.author).toBeNull();
    expect(ok.data.sources[1]?.capturedAt).toBeNull();
    expect(ok.data.sources[1]?.files).toEqual([]);
  });

  it('未知顶层字段直接拒绝（防止拼写错误静默丢失内容）', () => {
    const input = makeValidInput();
    input.unknownField = true;
    const parsed = tripPackSchema.safeParse(input);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.some((issue) => issue.code === 'unrecognized_keys')).toBe(true);
  });

  it('拒绝未知的 POI 嵌套字段', () => {
    const input = makeValidInput();
    input.pois[0].rating = 5;
    expect(tripPackSchema.safeParse(input).success).toBe(false);
  });

  it('拒绝非对象根节点', () => {
    expect(tripPackSchema.safeParse(null).success).toBe(false);
    expect(tripPackSchema.safeParse([]).success).toBe(false);
    expect(tripPackSchema.safeParse('pack').success).toBe(false);
  });

  it('schemaVersion 只接受字面量 1', () => {
    const input = makeValidInput();
    input.schemaVersion = 2;
    expect(tripPackSchema.safeParse(input).success).toBe(false);
  });

  it('revision 必须为正整数', () => {
    for (const bad of [0, -1, 1.5, '1']) {
      const input = makeValidInput();
      input.revision = bad;
      expect(tripPackSchema.safeParse(input).success).toBe(false);
    }
  });
});

describe('trip 字段约束', () => {
  it('trip.id 接受带前缀 ULID、纯 ULID、UUID，拒绝随意字符串', () => {
    const accepted = [
      'trip-01J9F2K3M4N5P6Q7R8S9T0ABCD',
      '01J9F2K3M4N5P6Q7R8S9T0ABCD',
      '3f2a1c4e-8b6d-4f9a-a1b2-c3d4e5f6a7b8',
    ];
    for (const id of accepted) {
      const input = makeValidInput();
      input.trip.id = id;
      expect(tripPackSchema.safeParse(input).success, id).toBe(true);
    }

    const rejected = ['', 'trip-123', 'my trip', '01J9F2K3M4N5P6Q7R8S9T0ABC', 'trip_01J9F2K3M4N5P6Q7R8S9T0ABCD'];
    for (const id of rejected) {
      const input = makeValidInput();
      input.trip.id = id;
      expect(tripPackSchema.safeParse(input).success, id).toBe(false);
    }
  });

  it('trip.status 只接受三种状态', () => {
    for (const status of ['planning', 'ongoing', 'completed']) {
      const input = makeValidInput();
      input.trip.status = status;
      expect(tripPackSchema.safeParse(input).success).toBe(true);
    }
    const input = makeValidInput();
    input.trip.status = 'done';
    expect(tripPackSchema.safeParse(input).success).toBe(false);
  });

  it('日期必须是真实存在的 YYYY-MM-DD', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', '20261230', '2026-12-30T00:00:00Z']) {
      const input = makeValidInput();
      input.trip.startDate = bad;
      expect(tripPackSchema.safeParse(input).success, bad).toBe(false);
    }
    expect(isValidCalendarDate('2028-02-29')).toBe(true);
    expect(isValidCalendarDate('2027-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-01-31')).toBe(true);
  });
});

describe('city 字段约束', () => {
  it('adminCode 必须为 6 位数字', () => {
    for (const bad of ['50000', '5000000', 'abc123', '']) {
      const input = makeValidInput();
      input.city.adminCode = bad;
      expect(tripPackSchema.safeParse(input).success, bad).toBe(false);
    }
  });

  it('中心坐标必须在合法经纬度区间', () => {
    const input = makeValidInput();
    input.city.center = [200, 29.5];
    expect(tripPackSchema.safeParse(input).success).toBe(false);

    const input2 = makeValidInput();
    input2.city.center = [106.5, 60];
    expect(tripPackSchema.safeParse(input2).success).toBe(false);
  });
});

describe('POI 坐标与分类规则', () => {
  it('geo=unknown 时不得填经纬度', () => {
    const input = makeValidInput();
    input.pois[1].lng = 106.5;
    const parsed = tripPackSchema.safeParse(input);
    expect(parsed.success).toBe(false);
  });

  it('geo=gcj02 时必须同时提供经纬度', () => {
    const input = makeValidInput();
    input.pois[0].lng = null;
    expect(tripPackSchema.safeParse(input).success).toBe(false);
  });

  it('geo 省略时默认 gcj02，仍要求坐标', () => {
    const input = makeValidInput();
    delete input.pois[0].geo;
    expect(tripPackSchema.safeParse(input).success).toBe(true);

    const missing = makeValidInput();
    delete missing.pois[0].geo;
    delete missing.pois[0].lng;
    delete missing.pois[0].lat;
    expect(tripPackSchema.safeParse(missing).success).toBe(false);
  });

  it('拒绝越界坐标', () => {
    const lowLng = makeValidInput();
    lowLng.pois[0].lng = 72;
    expect(tripPackSchema.safeParse(lowLng).success).toBe(false);

    const highLat = makeValidInput();
    highLat.pois[0].lat = 55;
    expect(tripPackSchema.safeParse(highLat).success).toBe(false);
  });

  it('cat 只接受五种分类；poi id 必须唯一格式合法', () => {
    const input = makeValidInput();
    input.pois[0].cat = 'hotel';
    expect(tripPackSchema.safeParse(input).success).toBe(false);

    const badId = makeValidInput();
    badId.pois[0].id = '洪崖洞';
    expect(tripPackSchema.safeParse(badId).success).toBe(false);
  });
});

describe('days 字段约束', () => {
  it('time 为 24 小时制 HH:mm，允许 null', () => {
    expect(isValidTime('00:00')).toBe(true);
    expect(isValidTime('09:00')).toBe(true);
    expect(isValidTime('23:59')).toBe(true);
    expect(isValidTime('24:00')).toBe(false);
    expect(isValidTime('9:00')).toBe(false);

    for (const bad of ['24:00', '9:00', '09:60', '09:00:00']) {
      const input = makeValidInput();
      input.days[0].items[0].time = bad;
      expect(tripPackSchema.safeParse(input).success, bad).toBe(false);
    }

    const input = makeValidInput();
    input.days[0].items[0].time = null;
    expect(tripPackSchema.safeParse(input).success).toBe(true);
  });

  it('transit.mode 只允许 walk / taxi / metro，minutes 为非负整数', () => {
    for (const bad of ['bus', 'drive', '']) {
      const input = makeValidInput();
      input.days[0].items[0].transit.mode = bad;
      expect(tripPackSchema.safeParse(input).success, bad).toBe(false);
    }
    for (const bad of [-1, 1.5, '20', null]) {
      const input = makeValidInput();
      input.days[0].items[0].transit.minutes = bad;
      expect(tripPackSchema.safeParse(input).success, String(bad)).toBe(false);
    }
  });

  it('day.index 为正整数，items 缺省为空数组', () => {
    const input = makeValidInput();
    delete input.days[1].items;
    const parsed = tripPackSchema.safeParse(input);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.days[1]?.items).toEqual([]);

    const bad = makeValidInput();
    bad.days[0].index = 0;
    expect(tripPackSchema.safeParse(bad).success).toBe(false);
  });
});

describe('foods 与 guide 约束', () => {
  it('foods[].name 必填', () => {
    const input = makeValidInput();
    input.foods[0].name = '   ';
    expect(tripPackSchema.safeParse(input).success).toBe(false);
  });

  it('guide block 仅支持 text（字符串）与 list（非空字符串数组）', () => {
    const text = makeValidInput();
    text.guide[0].blocks = [{ type: 'text', content: '任意文本' }];
    expect(tripPackSchema.safeParse(text).success).toBe(true);

    const wrongContent = makeValidInput();
    wrongContent.guide[0].blocks = [{ type: 'list', content: '不是数组' }];
    expect(tripPackSchema.safeParse(wrongContent).success).toBe(false);

    const unknownType = makeValidInput();
    unknownType.guide[0].blocks = [{ type: 'table', content: [] }];
    expect(tripPackSchema.safeParse(unknownType).success).toBe(false);

    const emptyList = makeValidInput();
    emptyList.guide[0].blocks = [{ type: 'list', content: [] }];
    expect(tripPackSchema.safeParse(emptyList).success).toBe(false);
  });
});

describe('图片路径规则', () => {
  it('只允许 images/ 下 ASCII 文件名的 webp/png/jpg/jpeg', () => {
    const accepted = ['images/a.webp', 'images/hong-ya-dong_2.png', 'images/x.jpeg'];
    for (const path of accepted) {
      expect(isValidImagePath(path), path).toBe(true);
    }

    const rejected = [
      '/images/a.webp',
      'images/../secret.webp',
      'images/sub/a.webp',
      'images/a.gif',
      'images/a.JPG',
      'images/.hidden.webp',
      'images/洪崖洞.webp',
      'a.webp',
      'images/a.webp/',
      'images/a..b.webp',
      'images\\a.webp',
    ];
    for (const path of rejected) {
      expect(isValidImagePath(path), path).toBe(false);
    }
  });

  it('POI photo 与来源 files 复用同一路径规则', () => {
    const badPhoto = makeValidInput();
    badPhoto.pois[0].photo = '../outside.webp';
    expect(tripPackSchema.safeParse(badPhoto).success).toBe(false);

    const badFile = makeValidInput();
    badFile.sources[0].files = ['images/missing.gif'];
    expect(tripPackSchema.safeParse(badFile).success).toBe(false);
  });
});
