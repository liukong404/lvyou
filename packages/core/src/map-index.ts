import type { City, Food, Poi, TripStatus } from './schema.js';
import { CHINA_LAT_RANGE, CHINA_LNG_RANGE, TRIP_STATUSES } from './schema.js';

/** 足迹地图的输入：T05 城市字典项（GCJ-02 中心点）。 */
export type FootprintCity = Pick<City, 'adminCode' | 'name' | 'province' | 'center'>;

/**
 * 足迹地图的输入：本地行程及其城市内容摘要。
 *
 * - `id` 用于发现本地数据的重复主键，防止统计被重复计算。
 * - `pois` / `foods` 只需传入计数所需字段；所有状态的行程内容都计入
 *   「看景点 N / 看美食 M」，点亮与计划只由 status 决定。
 * - 跨行程按 T22 城市卡片流的口径去重：景点按 POI id，美食按 poiId
 *   （缺失时按名称归一化）。
 */
export interface FootprintTrip {
  id: string;
  cityAdminCode: string;
  status: TripStatus;
  pois: ReadonlyArray<Pick<Poi, 'id' | 'cat'>>;
  foods: ReadonlyArray<Pick<Food, 'poiId' | 'name'>>;
}

export interface CityFootprint {
  adminCode: string;
  name: string;
  province: string;
  provinceAdcode: string;
  /** GCJ-02；渲染足迹地图前再调用 gcj02ToWgs84。 */
  center: [number, number];
  lit: boolean;
  planned: boolean;
  tripCount: number;
  spotCount: number;
  foodCount: number;
}

export interface ProvinceFootprint {
  provinceName: string;
  provinceAdcode: string;
  totalCities: number;
  litCityCount: number;
  plannedCityCount: number;
  cities: CityFootprint[];
}

export interface FootprintStats {
  totalCities: number;
  litCityCount: number;
  plannedCityCount: number;
  tripCount: number;
}

export interface FootprintIndex {
  stats: FootprintStats;
  provinces: readonly ProvinceFootprint[];
}

export type FootprintIndexErrorCode =
  | 'INVALID_CITY'
  | 'DUPLICATE_CITY'
  | 'PROVINCE_CONFLICT'
  | 'INVALID_TRIP'
  | 'DUPLICATE_TRIP'
  | 'UNKNOWN_CITY';

export class FootprintIndexError extends Error {
  override readonly name = 'FootprintIndexError';

  constructor(
    readonly code: FootprintIndexErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const ADMIN_CODE_RE = /^\d{6}$/;
const STATUS_SET: ReadonlySet<string> = new Set(TRIP_STATUSES);

function provinceAdcodeOf(adminCode: string): string {
  return `${adminCode.slice(0, 2)}0000`;
}

function normalizeCatalogName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function assertCity(city: FootprintCity): void {
  if (!ADMIN_CODE_RE.test(city.adminCode)) {
    throw new FootprintIndexError('INVALID_CITY', `城市行政区划代码无效：${city.adminCode}（应为 6 位数字）`);
  }
  if (city.name.trim().length === 0 || city.province.trim().length === 0) {
    throw new FootprintIndexError('INVALID_CITY', `城市 ${city.adminCode} 缺少名称或省份`);
  }
  const [lng, lat] = city.center;
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < CHINA_LNG_RANGE[0] ||
    lng > CHINA_LNG_RANGE[1] ||
    lat < CHINA_LAT_RANGE[0] ||
    lat > CHINA_LAT_RANGE[1]
  ) {
    throw new FootprintIndexError('INVALID_CITY', `城市 ${city.adminCode} 的中心坐标超出中国范围`);
  }
}

/**
 * 按省份分组并派生省级行政区划代码；保持输入中省份与城市的首次出现顺序。
 * 同一省份出现不同 adcode 或同一 adcode 出现不同省名时 fail-closed。
 */
export function groupByProvince(cities: readonly FootprintCity[]): readonly ProvinceFootprint[] {
  const groups = new Map<string, ProvinceFootprint>();
  const seen = new Set<string>();

  for (const city of cities) {
    assertCity(city);
    if (seen.has(city.adminCode)) {
      throw new FootprintIndexError('DUPLICATE_CITY', `城市行政区划代码重复：${city.adminCode}`);
    }
    seen.add(city.adminCode);

    const provinceAdcode = provinceAdcodeOf(city.adminCode);
    const existingByName = groups.get(city.province);
    if (existingByName) {
      if (existingByName.provinceAdcode !== provinceAdcode) {
        throw new FootprintIndexError(
          'PROVINCE_CONFLICT',
          `省份“${city.province}”存在冲突的行政区划代码：${existingByName.provinceAdcode} / ${provinceAdcode}`,
        );
      }
    } else {
      const existingByCode = [...groups.values()].find((p) => p.provinceAdcode === provinceAdcode);
      if (existingByCode && existingByCode.provinceName !== city.province) {
        throw new FootprintIndexError(
          'PROVINCE_CONFLICT',
          `省级代码 ${provinceAdcode} 同时对应“${existingByCode.provinceName}”和“${city.province}”`,
        );
      }
      groups.set(city.province, {
        provinceName: city.province,
        provinceAdcode,
        totalCities: 0,
        litCityCount: 0,
        plannedCityCount: 0,
        cities: [],
      });
    }

    const province = groups.get(city.province)!;
    province.cities.push({
      adminCode: city.adminCode,
      name: city.name,
      province: city.province,
      provinceAdcode,
      center: [city.center[0], city.center[1]],
      lit: false,
      planned: false,
      tripCount: 0,
      spotCount: 0,
      foodCount: 0,
    });
  }

  for (const province of groups.values()) {
    province.totalCities = province.cities.length;
  }
  return [...groups.values()];
}

interface CityAccumulator {
  lit: boolean;
  active: boolean;
  tripCount: number;
  spotIds: Set<string>;
  foodKeys: Set<string>;
}

/**
 * 构建足迹索引：点亮/计划状态、城市内容计数与省级聚合全部由本地数据派生。
 *
 * - 点亮：至少一条 completed（优先于计划）。
 * - 计划：未点亮，且至少一条 planning/ongoing。
 * - 行程数：该城市全部状态的行程数。
 * - 内容数：该城市全部状态行程的去重内容数。
 *
 * 输入不完整或主键重复时抛 FootprintIndexError，调用方应展示错误/列表降级，
 * 而不是静默展示错误统计。
 */
export function buildFootprintIndex(
  cities: readonly FootprintCity[],
  trips: readonly FootprintTrip[],
): FootprintIndex {
  const provinces = groupByProvince(cities) as ProvinceFootprint[];
  const accumulators = new Map<string, CityAccumulator>();
  for (const province of provinces) {
    for (const city of province.cities) {
      accumulators.set(city.adminCode, {
        lit: false,
        active: false,
        tripCount: 0,
        spotIds: new Set<string>(),
        foodKeys: new Set<string>(),
      });
    }
  }

  const tripIds = new Set<string>();
  let totalTripCount = 0;
  for (const trip of trips) {
    if (typeof trip.id !== 'string' || trip.id.trim().length === 0) {
      throw new FootprintIndexError('INVALID_TRIP', '行程缺少有效 id');
    }
    if (tripIds.has(trip.id)) {
      throw new FootprintIndexError('DUPLICATE_TRIP', `行程 id 重复：${trip.id}`);
    }
    tripIds.add(trip.id);
    if (!STATUS_SET.has(trip.status)) {
      throw new FootprintIndexError('INVALID_TRIP', `行程 ${trip.id} 的状态无效：${String(trip.status)}`);
    }
    const accumulator = accumulators.get(trip.cityAdminCode);
    if (!accumulator) {
      throw new FootprintIndexError('UNKNOWN_CITY', `行程 ${trip.id} 引用了未知城市：${trip.cityAdminCode}`);
    }
    if (!Array.isArray(trip.pois) || !Array.isArray(trip.foods)) {
      throw new FootprintIndexError('INVALID_TRIP', `行程 ${trip.id} 缺少 pois/foods 内容数组`);
    }

    accumulator.tripCount += 1;
    totalTripCount += 1;
    if (trip.status === 'completed') accumulator.lit = true;
    if (trip.status === 'planning' || trip.status === 'ongoing') accumulator.active = true;

    for (const poi of trip.pois) {
      if (typeof poi.id !== 'string' || poi.id.trim().length === 0) {
        throw new FootprintIndexError('INVALID_TRIP', `行程 ${trip.id} 的 POI 缺少有效 id`);
      }
      if (poi.cat === 'spot') accumulator.spotIds.add(poi.id);
    }
    for (const food of trip.foods) {
      if (typeof food.name !== 'string' || food.name.trim().length === 0) {
        throw new FootprintIndexError('INVALID_TRIP', `行程 ${trip.id} 的美食缺少名称`);
      }
      const key =
        food.poiId != null
          ? `poi:${food.poiId}`
          : `name:${normalizeCatalogName(food.name)}`;
      accumulator.foodKeys.add(key);
    }
  }

  let litCityCount = 0;
  let plannedCityCount = 0;
  for (const province of provinces) {
    let provinceLit = 0;
    let provincePlanned = 0;
    for (const city of province.cities) {
      const accumulator = accumulators.get(city.adminCode)!;
      city.lit = accumulator.lit;
      city.planned = !accumulator.lit && accumulator.active;
      city.tripCount = accumulator.tripCount;
      city.spotCount = accumulator.spotIds.size;
      city.foodCount = accumulator.foodKeys.size;
      if (city.lit) {
        provinceLit += 1;
        litCityCount += 1;
      } else if (city.planned) {
        provincePlanned += 1;
        plannedCityCount += 1;
      }
    }
    province.litCityCount = provinceLit;
    province.plannedCityCount = provincePlanned;
  }

  return {
    stats: {
      totalCities: provinces.reduce((sum, province) => sum + province.totalCities, 0),
      litCityCount,
      plannedCityCount,
      tripCount: totalTripCount,
    },
    provinces,
  };
}

/**
 * 全国视图 marker 的数据源：只返回已点亮与计划中城市，绝不含未点亮城市。
 * 顺序保持省份与城市在字典中的顺序。
 */
export function getNationalMapCities(index: FootprintIndex): readonly CityFootprint[] {
  return index.provinces.flatMap((province) =>
    province.cities.filter((city) => city.lit || city.planned),
  );
}

/**
 * 取省视图：可按省名或省级 adcode 查找；不存在返回 undefined。
 * 省视图包含该省全部地级及以上城市（含未点亮）。
 */
export function getProvinceView(
  index: FootprintIndex,
  provinceNameOrAdcode: string,
): ProvinceFootprint | undefined {
  return index.provinces.find(
    (province) =>
      province.provinceName === provinceNameOrAdcode ||
      province.provinceAdcode === provinceNameOrAdcode,
  );
}
