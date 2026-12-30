import { describe, expect, it } from 'vitest';
import {
  FootprintIndexError,
  buildFootprintIndex,
  getNationalMapCities,
  getProvinceView,
  groupByProvince,
} from '../src/map-index.js';
import type { FootprintCity, FootprintTrip } from '../src/map-index.js';
import type { TripStatus } from '../src/schema.js';

const cities: FootprintCity[] = [
  { adminCode: '110000', name: '北京市', province: '北京市', center: [116.4074, 39.9042] },
  { adminCode: '310000', name: '上海市', province: '上海市', center: [121.4737, 31.2304] },
  { adminCode: '440100', name: '广州市', province: '广东省', center: [113.2644, 23.1291] },
  { adminCode: '440300', name: '深圳市', province: '广东省', center: [114.0579, 22.5431] },
  { adminCode: '440600', name: '佛山市', province: '广东省', center: [113.1214, 23.0215] },
  { adminCode: '330100', name: '杭州市', province: '浙江省', center: [120.1551, 30.2741] },
  { adminCode: '330200', name: '宁波市', province: '浙江省', center: [121.5503, 29.8746] },
];

function trip(
  id: string,
  cityAdminCode: string,
  status: TripStatus,
  pois: FootprintTrip['pois'] = [],
  foods: FootprintTrip['foods'] = [],
): FootprintTrip {
  return { id, cityAdminCode, status, pois, foods };
}

const trips: FootprintTrip[] = [
  trip(
    'trip-beijing-completed',
    '110000',
    'completed',
    [
      { id: 'tiananmen', cat: 'spot' },
      { id: 'roast-duck', cat: 'food' },
    ],
    [
      { poiId: 'food-1', name: '北京烤鸭' },
      { poiId: null, name: ' 炸酱面 ' },
    ],
  ),
  trip(
    'trip-beijing-planning',
    '110000',
    'planning',
    [{ id: 'tiananmen', cat: 'spot' }],
    [{ poiId: null, name: '炸酱面' }],
  ),
  trip('trip-shanghai-completed', '310000', 'completed'),
  trip(
    'trip-guangzhou-ongoing',
    '440100',
    'ongoing',
    [{ id: 'chenjiaci', cat: 'spot' }],
    [{ poiId: null, name: '早茶' }],
  ),
  trip('trip-shenzhen-planning', '440300', 'planning', [{ id: 'window-world', cat: 'spot' }]),
  trip('trip-foshan-completed', '440600', 'completed'),
];

function expectIndexError(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error('应当抛出 FootprintIndexError');
  } catch (error) {
    expect(error).toBeInstanceOf(FootprintIndexError);
    expect((error as FootprintIndexError).code).toBe(code);
  }
}

describe('groupByProvince', () => {
  it('按首次出现顺序分组并派生省级 adcode', () => {
    const provinces = groupByProvince(cities);
    expect(provinces.map((p) => p.provinceName)).toEqual(['北京市', '上海市', '广东省', '浙江省']);
    expect(provinces.map((p) => p.provinceAdcode)).toEqual(['110000', '310000', '440000', '330000']);
    expect(provinces.find((p) => p.provinceName === '广东省')?.cities.map((c) => c.name)).toEqual([
      '广州市',
      '深圳市',
      '佛山市',
    ]);
    expect(provinces.find((p) => p.provinceName === '浙江省')?.totalCities).toBe(2);
  });

  it('拒绝重复城市代码', () => {
    expectIndexError(
      () => groupByProvince([cities[0]!, cities[0]!]),
      'DUPLICATE_CITY',
    );
  });

  it('拒绝同一省份名对应不同省级代码', () => {
    expectIndexError(
      () =>
        groupByProvince([
          cities[2]!,
          { adminCode: '330100', name: '同名市', province: '广东省', center: [120, 30] },
        ]),
      'PROVINCE_CONFLICT',
    );
  });

  it('拒绝空名称或越界中心点', () => {
    expectIndexError(
      () => groupByProvince([{ ...cities[0]!, name: ' ' }]),
      'INVALID_CITY',
    );
    expectIndexError(
      () => groupByProvince([{ ...cities[0]!, center: [0, 0] }]),
      'INVALID_CITY',
    );
  });
});

describe('buildFootprintIndex', () => {
  const index = buildFootprintIndex(cities, trips);

  it('统计点亮、计划中与全部行程', () => {
    expect(index.stats).toEqual({
      totalCities: 7,
      litCityCount: 3,
      plannedCityCount: 2,
      tripCount: 6,
    });
    expect(index.provinces.map((p) => p.provinceName)).toEqual(['北京市', '上海市', '广东省', '浙江省']);
    expect(index.provinces.find((p) => p.provinceName === '广东省')).toMatchObject({
      totalCities: 3,
      litCityCount: 1,
      plannedCityCount: 2,
    });
  });

  it('已完成优先于计划中，照明/计划语义互斥', () => {
    const beijing = getProvinceView(index, '北京市')!.cities[0]!;
    expect(beijing).toMatchObject({ lit: true, planned: false, tripCount: 2 });
    const guangzhou = getProvinceView(index, '440000')!.cities[0]!;
    expect(guangzhou).toMatchObject({ lit: false, planned: true, tripCount: 1 });
  });

  it('省视图包含全部城市，未点亮城市不点亮也不计划', () => {
    const zhejiang = getProvinceView(index, '浙江省')!;
    expect(zhejiang.totalCities).toBe(2);
    expect(zhejiang.cities.every((city) => !city.lit && !city.planned)).toBe(true);
    expect(zhejiang.cities.every((city) => city.tripCount === 0)).toBe(true);
  });

  it('按城市去重内容：景点按 id，美食按 poiId 或归一化名称', () => {
    const beijing = getProvinceView(index, '北京市')!.cities[0]!;
    expect(beijing.spotCount).toBe(1);
    expect(beijing.foodCount).toBe(2);
    const guangzhou = getProvinceView(index, '广东省')!.cities[0]!;
    expect(guangzhou.spotCount).toBe(1);
    expect(guangzhou.foodCount).toBe(1);
  });

  it('内容计数来自全部状态行程，城市中心保持 GCJ-02 原值', () => {
    const shenzhen = getProvinceView(index, '440000')!.cities[1]!;
    expect(shenzhen).toMatchObject({ planned: true, spotCount: 1, foodCount: 0, tripCount: 1 });
    expect(shenzhen.center).toEqual([114.0579, 22.5431]);
    expect(shenzhen.center).not.toBe(cities[3]!.center);
  });

  it('全国 marker 只含已点亮与计划中城市', () => {
    const national = getNationalMapCities(index);
    expect(national.map((city) => city.adminCode)).toEqual([
      '110000',
      '310000',
      '440100',
      '440300',
      '440600',
    ]);
    expect(national.every((city) => city.lit || city.planned)).toBe(true);
  });

  it('省视图可按省名或 adcode 查找，未知省份返回 undefined', () => {
    expect(getProvinceView(index, '广东省')).toBe(getProvinceView(index, '440000'));
    expect(getProvinceView(index, '990000')).toBeUndefined();
  });

  it('无行程时返回空足迹而不是错误', () => {
    const empty = buildFootprintIndex(cities, []);
    expect(empty.stats).toEqual({
      totalCities: 7,
      litCityCount: 0,
      plannedCityCount: 0,
      tripCount: 0,
    });
    expect(getNationalMapCities(empty)).toEqual([]);
  });

  it('拒绝未知城市、重复行程和无效状态', () => {
    expectIndexError(
      () => buildFootprintIndex(cities, [trip('trip-x', '999999', 'completed')]),
      'UNKNOWN_CITY',
    );
    expectIndexError(
      () =>
        buildFootprintIndex(cities, [
          trip('same', '110000', 'completed'),
          trip('same', '310000', 'completed'),
        ]),
      'DUPLICATE_TRIP',
    );
    expectIndexError(
      () =>
        buildFootprintIndex(cities, [
          trip('bad-status', '110000', 'cancelled' as TripStatus),
        ]),
      'INVALID_TRIP',
    );
  });

  it('拒绝缺少内容数组或空美食名称的损坏行程', () => {
    expectIndexError(
      () =>
        buildFootprintIndex(cities, [
          { id: 'broken', cityAdminCode: '110000', status: 'completed' } as FootprintTrip,
        ]),
      'INVALID_TRIP',
    );
    expectIndexError(
      () =>
        buildFootprintIndex(cities, [
          trip('broken-food', '110000', 'planning', [], [{ poiId: null, name: ' ' }]),
        ]),
      'INVALID_TRIP',
    );
  });
});
