import type { z } from 'zod';
import { TRIP_PACK_SCHEMA_VERSION, tripPackSchema } from './schema.js';
import type { TripPack, TripStatus } from './schema.js';

export type IssueSeverity = 'error' | 'warning';

/** 领域层校验错误码；CLI 层的文件/zip 错误码定义在 pack-validator。 */
export type ValidationIssueCode =
  | 'SCHEMA_INVALID'
  | 'SCHEMA_VERSION_UNSUPPORTED'
  | 'DATE_RANGE_INVALID'
  | 'POI_ID_DUPLICATE'
  | 'SOURCE_ID_DUPLICATE'
  | 'POI_SOURCE_MISSING'
  | 'TRANSIT_SOURCE_MISSING'
  | 'FOOD_SOURCE_MISSING'
  | 'FOOD_POI_MISSING'
  | 'FOOD_POI_NOT_FOOD'
  | 'DAY_POI_MISSING'
  | 'DAY_INDEX_NOT_CONSECUTIVE'
  | 'DAY_POI_DUPLICATE'
  | 'DAY_TIME_OUT_OF_ORDER'
  | 'IMAGE_MISSING'
  | 'CITY_UNKNOWN'
  | 'CITY_CHECK_SKIPPED'
  | 'IMAGE_CHECK_SKIPPED';

export interface ValidationIssue {
  severity: IssueSeverity;
  code: ValidationIssueCode;
  /** 字段路径，例如 pois[0].sourceId；文件级问题为 '(pack)'。 */
  path: string;
  message: string;
}

export interface TripPackSummary {
  city: string;
  province: string;
  adminCode: string;
  title: string;
  startDate: string;
  endDate: string;
  status: TripStatus;
  counts: {
    pois: number;
    /** cat=spot 的 POI 数（卡片流景点卡） */
    spots: number;
    /** cat=food 的 POI 数 */
    foodPois: number;
    foods: number;
    days: number;
    sources: number;
    guideSections: number;
    /** 被 POI / 美食 / 来源引用的去重图片数 */
    referencedImages: number;
  };
  locatedPois: number;
  unlocatedPois: number;
}

export interface ValidateTripPackOptions {
  /** 城市字典查询：adminCode 是否存在。不提供时给出 CITY_CHECK_SKIPPED 警告。 */
  cityExists?: (adminCode: string) => boolean;
  /** 包内图片存在性查询（参数为包内相对路径，如 images/a.webp）。不提供时给出 IMAGE_CHECK_SKIPPED 警告。 */
  imageExists?: (imagePath: string) => boolean;
}

export interface TripPackValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  /** 结构校验通过时回传规范化后的 pack（缺省可选字段已补齐）。 */
  pack?: TripPack;
  summary?: TripPackSummary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const segment of path) {
    if (typeof segment === 'number') {
      out += `[${segment}]`;
    } else {
      const key = String(segment);
      out += out === '' ? key : `.${key}`;
    }
  }
  return out;
}

function mapZodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => {
    const basePath = formatPath(issue.path);
    if (issue.code === 'unrecognized_keys') {
      const keys = issue.keys;
      const path = basePath === '' ? keys.join(', ') : `${basePath}（${keys.join(', ')}）`;
      return {
        severity: 'error',
        code: 'SCHEMA_INVALID',
        path,
        message: `存在未定义的字段：${keys.join('、')}`,
      };
    }
    return {
      severity: 'error',
      code: 'SCHEMA_INVALID',
      path: basePath === '' ? '(root)' : basePath,
      message: issue.message,
    };
  });
}

function summarize(pack: TripPack): TripPackSummary {
  const images = new Set<string>();
  for (const poi of pack.pois) if (poi.photo !== null) images.add(poi.photo);
  for (const food of pack.foods) if (food.photo !== null) images.add(food.photo);
  for (const source of pack.sources) for (const file of source.files) images.add(file);

  const unlocatedPois = pack.pois.filter((poi) => poi.geo === 'unknown' || poi.lng == null || poi.lat == null).length;

  return {
    city: pack.city.name,
    province: pack.city.province,
    adminCode: pack.city.adminCode,
    title: pack.trip.title,
    startDate: pack.trip.startDate,
    endDate: pack.trip.endDate,
    status: pack.trip.status,
    counts: {
      pois: pack.pois.length,
      spots: pack.pois.filter((poi) => poi.cat === 'spot').length,
      foodPois: pack.pois.filter((poi) => poi.cat === 'food').length,
      foods: pack.foods.length,
      days: pack.days.length,
      sources: pack.sources.length,
      guideSections: pack.guide.length,
      referencedImages: images.size,
    },
    locatedPois: pack.pois.length - unlocatedPois,
    unlocatedPois,
  };
}

/**
 * 校验 Trip Pack v1。
 *
 * 结构校验（zod）→ 版本 → 日期区间 → id 唯一性 → 引用完整性 →
 * 图片存在性（可选）→ 城市字典（可选）→ 业务告警（天序号、同日重复、时间顺序）。
 *
 * 不读取文件系统、不访问网络：所有外部事实通过 options 注入，便于 App、
 * 校验器与单测复用同一套规则。
 */
export function validateTripPack(input: unknown, options: ValidateTripPackOptions = {}): TripPackValidationResult {
  const issues: ValidationIssue[] = [];
  const pushError = (code: ValidationIssueCode, path: string, message: string): void => {
    issues.push({ severity: 'error', code, path, message });
  };
  const pushWarning = (code: ValidationIssueCode, path: string, message: string): void => {
    issues.push({ severity: 'warning', code, path, message });
  };

  if (!isRecord(input)) {
    pushError('SCHEMA_INVALID', '(root)', 'Trip Pack 根节点必须是 JSON 对象');
    return { ok: false, issues };
  }

  // 版本优先于结构校验，给出明确的“请升级”提示，而不是一堆字段错误。
  const rawVersion = input.schemaVersion;
  if (typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion !== TRIP_PACK_SCHEMA_VERSION) {
    const hint =
      rawVersion > TRIP_PACK_SCHEMA_VERSION
        ? `该文件由更新版本生成，请升级 App / 校验器（当前支持 v${TRIP_PACK_SCHEMA_VERSION}）`
        : `版本过低，当前仅支持 v${TRIP_PACK_SCHEMA_VERSION}`;
    pushError('SCHEMA_VERSION_UNSUPPORTED', 'schemaVersion', `不支持的 schemaVersion=${rawVersion}：${hint}`);
    return { ok: false, issues };
  }

  const parsed = tripPackSchema.safeParse(input);
  if (!parsed.success) {
    issues.push(...mapZodIssues(parsed.error));
    return { ok: false, issues };
  }
  const pack = parsed.data;

  // ---- 日期区间 ----
  if (pack.trip.endDate < pack.trip.startDate) {
    pushError(
      'DATE_RANGE_INVALID',
      'trip.endDate',
      `结束日期 ${pack.trip.endDate} 早于开始日期 ${pack.trip.startDate}`,
    );
  }

  // ---- 唯一性 ----
  const sourceIds = new Set<string>();
  pack.sources.forEach((source, index) => {
    if (sourceIds.has(source.id)) {
      pushError('SOURCE_ID_DUPLICATE', `sources[${index}].id`, `来源 id "${source.id}" 重复`);
    }
    sourceIds.add(source.id);
  });

  const poiById = new Map<string, TripPack['pois'][number]>();
  pack.pois.forEach((poi, index) => {
    if (poiById.has(poi.id)) {
      pushError('POI_ID_DUPLICATE', `pois[${index}].id`, `POI id "${poi.id}" 重复`);
    } else {
      poiById.set(poi.id, poi);
    }
  });

  // ---- 引用完整性 ----
  const checkSource = (sourceId: string, path: string, code: ValidationIssueCode): void => {
    if (!sourceIds.has(sourceId)) {
      pushError(code, path, `引用的来源 "${sourceId}" 不存在于 sources`);
    }
  };

  let hasImageRefs = false;
  const checkImage = (imagePath: string, path: string): void => {
    hasImageRefs = true;
    if (options.imageExists && !options.imageExists(imagePath)) {
      pushError('IMAGE_MISSING', path, `图片 "${imagePath}" 不存在于包内 images/ 目录`);
    }
  };

  pack.pois.forEach((poi, index) => {
    checkSource(poi.sourceId, `pois[${index}].sourceId`, 'POI_SOURCE_MISSING');
    if (poi.photo !== null) checkImage(poi.photo, `pois[${index}].photo`);
  });

  pack.days.forEach((day, dayIndex) => {
    if (day.index !== dayIndex + 1) {
      pushError(
        'DAY_INDEX_NOT_CONSECUTIVE',
        `days[${dayIndex}].index`,
        `days[].index 必须从 1 开始连续递增：第 ${dayIndex + 1} 项的 index 应为 ${dayIndex + 1}，实际为 ${day.index}`,
      );
    }

    const seenPois = new Set<string>();
    let lastTime: string | null = null;
    day.items.forEach((item, itemIndex) => {
      const itemPath = `days[${dayIndex}].items[${itemIndex}]`;
      if (!poiById.has(item.poiId)) {
        pushError('DAY_POI_MISSING', `${itemPath}.poiId`, `引用的 POI "${item.poiId}" 不存在于 pois`);
      }
      if (seenPois.has(item.poiId)) {
        pushWarning('DAY_POI_DUPLICATE', `${itemPath}.poiId`, `同一天重复安排了 POI "${item.poiId}"，如来源如此可忽略`);
      }
      seenPois.add(item.poiId);

      if (item.time !== null) {
        if (lastTime !== null && item.time < lastTime) {
          pushWarning(
            'DAY_TIME_OUT_OF_ORDER',
            `${itemPath}.time`,
            `时间 ${item.time} 早于上一条 ${lastTime}，请确认时间顺序是否符合来源`,
          );
        }
        lastTime = item.time;
      }

      const transit = item.transit;
      if (transit !== null && transit.sourceId !== null) {
        checkSource(transit.sourceId, `${itemPath}.transit.sourceId`, 'TRANSIT_SOURCE_MISSING');
      }
    });
  });

  pack.foods.forEach((food, index) => {
    if (food.poiId !== null) {
      const poi = poiById.get(food.poiId);
      if (!poi) {
        pushError('FOOD_POI_MISSING', `foods[${index}].poiId`, `引用的 POI "${food.poiId}" 不存在于 pois`);
      } else if (poi.cat !== 'food') {
        pushError('FOOD_POI_NOT_FOOD', `foods[${index}].poiId`, `foods[].poiId 必须指向 cat=food 的 POI，"${food.poiId}" 的 cat 为 ${poi.cat}`);
      }
    }
    checkSource(food.sourceId, `foods[${index}].sourceId`, 'FOOD_SOURCE_MISSING');
    if (food.photo !== null) checkImage(food.photo, `foods[${index}].photo`);
  });

  pack.sources.forEach((source, sourceIndex) => {
    source.files.forEach((file, fileIndex) => {
      checkImage(file, `sources[${sourceIndex}].files[${fileIndex}]`);
    });
  });

  // ---- 可选外部事实 ----
  if (options.cityExists) {
    if (!options.cityExists(pack.city.adminCode)) {
      pushError('CITY_UNKNOWN', 'city.adminCode', `行政区划代码 ${pack.city.adminCode} 不在城市字典中，也不是合法的自定义代码`);
    }
  } else {
    pushWarning('CITY_CHECK_SKIPPED', 'city.adminCode', '未提供城市字典，已跳过城市代码存在性校验');
  }

  if (hasImageRefs && !options.imageExists) {
    pushWarning('IMAGE_CHECK_SKIPPED', '(pack)', '未提供图片清单，已跳过图片存在性校验');
  }

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    issues,
    pack,
    summary: summarize(pack),
  };
}
