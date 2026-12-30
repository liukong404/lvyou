import { z } from 'zod';

/** 当前仅支持 v1；遇到更高版本必须拒绝并提示升级（见 validateTripPack）。 */
export const TRIP_PACK_SCHEMA_VERSION = 1 as const;

/** POI 分类。`food` 分类用于 foods[].poiId 的指向目标。 */
export const POI_CATEGORIES = ['spot', 'food', 'transit', 'stay', 'other'] as const;
export const TRANSIT_MODES = ['walk', 'taxi', 'metro'] as const;
export const TRIP_STATUSES = ['planning', 'ongoing', 'completed'] as const;
export const SOURCE_TYPES = ['screenshot', 'text', 'link', 'note'] as const;
export const META_GENERATED_BY = ['pc-ai', 'app', 'agent'] as const;

/** 中国内地（含港澳台坐标范围）经纬度取值区间，GCJ-02。 */
export const CHINA_LNG_RANGE = [73, 136] as const;
export const CHINA_LAT_RANGE = [3, 54] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * 图片只能位于包内根级 images/ 目录，且文件名仅允许 ASCII 字母、数字、点、下划线、连字符。
 * 限制 ASCII 的原因：zip 条目不保证带 UTF-8 标记，中文文件名在不同工具间会乱码。
 */
const IMAGE_PATH_RE = /^images\/(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]*\.(?:webp|png|jpg|jpeg)$/;

/** ULID（可带 trip- 前缀）或 UUID。 */
const TRIP_ID_RE =
  /^(?:trip-)?(?:[0-9A-HJKMNP-TV-Z]{26})$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

const POI_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SOURCE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** 校验 YYYY-MM-DD 是真实存在的日历日期（拒绝 2026-02-30 这类输入）。 */
export function isValidCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  if (year < 1900 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** 校验 HH:mm（24 小时制）。 */
export function isValidTime(value: string): boolean {
  return TIME_RE.test(value);
}

/** 校验包内图片相对路径。 */
export function isValidImagePath(value: string): boolean {
  return IMAGE_PATH_RE.test(value);
}

function text(max: number, label: string) {
  return z
    .string()
    .trim()
    .min(1, `${label}不能为空`)
    .max(max, `${label}不能超过 ${max} 个字符`);
}

function optionalText(max: number, label: string) {
  return z
    .string()
    .trim()
    .max(max, `${label}不能超过 ${max} 个字符`)
    .nullable()
    .default(null);
}

export const calendarDateSchema = z
  .string()
  .regex(DATE_RE, '日期格式应为 YYYY-MM-DD')
  .refine(isValidCalendarDate, '不是真实存在的日期');

export const imagePathSchema = z
  .string()
  .max(128, '图片路径不能超过 128 个字符')
  .regex(IMAGE_PATH_RE, '图片路径必须形如 images/<文件名>.webp|png|jpg|jpeg（仅 ASCII 文件名，不允许 ..）');

export const tripIdSchema = z
  .string()
  .regex(TRIP_ID_RE, 'trip.id 必须是 ULID（可带 trip- 前缀）或 UUID');

const poiIdSchema = z.string().regex(POI_ID_RE, 'POI id 只能包含字母、数字、下划线、连字符，长度 1-64');
const sourceIdSchema = z.string().regex(SOURCE_ID_RE, '来源 id 只能包含字母、数字、下划线、连字符，长度 1-32');

const lngSchema = z.number().min(CHINA_LNG_RANGE[0], '经度超出中国范围 73-136').max(CHINA_LNG_RANGE[1], '经度超出中国范围 73-136');
const latSchema = z.number().min(CHINA_LAT_RANGE[0], '纬度超出中国范围 3-54').max(CHINA_LAT_RANGE[1], '纬度超出中国范围 3-54');

const imageRefSchema = imagePathSchema.nullable().default(null);

export const tripSchema = z.strictObject({
  id: tripIdSchema,
  title: text(80, '行程标题'),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  status: z.enum(TRIP_STATUSES, 'status 只能是 planning / ongoing / completed'),
});

export const citySchema = z.strictObject({
  adminCode: z.string().regex(/^\d{6}$/, 'adminCode 必须是 6 位数字行政区划代码'),
  name: text(40, '城市名'),
  province: text(40, '省份名'),
  center: z.tuple([lngSchema, latSchema]),
});

export const poiSchema = z
  .strictObject({
    id: poiIdSchema,
    name: text(80, 'POI 名称'),
    cat: z.enum(POI_CATEGORIES, 'cat 只能是 spot / food / transit / stay / other'),
    district: z
      .string()
      .trim()
      .max(40, '区域名不能超过 40 个字符')
      .nullable()
      .default(null),
    geo: z.enum(['gcj02', 'unknown'], 'geo 只能是 gcj02 或 unknown').default('gcj02'),
    lng: lngSchema.nullable().optional(),
    lat: latSchema.nullable().optional(),
    ticket: optionalText(200, '门票'),
    hours: optionalText(200, '开放时间'),
    intro: optionalText(4000, '简介'),
    tips: optionalText(4000, '贴士'),
    photo: imageRefSchema,
    tags: z.array(text(24, '标签')).max(12, '标签最多 12 个').default([]),
    sourceId: sourceIdSchema,
  })
  .superRefine((poi, ctx) => {
    if (poi.geo === 'unknown') {
      if (poi.lng != null || poi.lat != null) {
        ctx.addIssue({
          code: 'custom',
          path: ['lng'],
          message: 'geo 为 unknown 时 lng/lat 必须为 null（不得硬填坐标）',
        });
      }
      return;
    }
    if (poi.lng == null || poi.lat == null) {
      ctx.addIssue({
        code: 'custom',
        path: ['geo'],
        message: 'geo 为 gcj02 时必须同时提供 lng 与 lat；无法定位请设为 geo:"unknown" 且经纬度为 null',
      });
    }
  });

export const transitSchema = z.strictObject({
  mode: z.enum(TRANSIT_MODES, 'transit.mode 只能是 walk / taxi / metro'),
  minutes: z.number().int('transit.minutes 必须是整数').min(0, 'transit.minutes 不能为负数').max(1440, 'transit.minutes 不能超过 1440'),
  note: optionalText(200, '通行备注'),
  sourceId: sourceIdSchema.nullable().default(null),
});

export const dayItemSchema = z.strictObject({
  poiId: poiIdSchema,
  time: z
    .string()
    .regex(TIME_RE, 'time 格式应为 HH:mm（24 小时制）')
    .nullable()
    .default(null),
  transit: transitSchema.nullable().default(null),
});

export const daySchema = z.strictObject({
  index: z.number().int('day.index 必须是整数').min(1, 'day.index 从 1 开始').max(366, 'day.index 不能超过 366'),
  items: z.array(dayItemSchema).max(100, '单日条目不能超过 100 条').default([]),
});

export const foodSchema = z.strictObject({
  poiId: poiIdSchema.nullable().default(null),
  name: text(80, '美食名称'),
  dishes: z.array(text(60, '推荐菜')).max(30, '推荐菜最多 30 个').default([]),
  price: optionalText(40, '人均/价格'),
  review: optionalText(2000, '短评'),
  photo: imageRefSchema,
  sourceId: sourceIdSchema,
});

export const guideBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('text'),
    content: text(5000, '文本块内容'),
  }),
  z.strictObject({
    type: z.literal('list'),
    content: z.array(text(500, '列表项')).min(1, '列表块至少 1 项').max(100, '列表块最多 100 项'),
  }),
]);

export const guideSectionSchema = z.strictObject({
  section: text(80, '指南小节标题'),
  blocks: z.array(guideBlockSchema).min(1, '指南小节至少 1 个内容块').max(50, '指南小节最多 50 个内容块'),
});

export const sourceSchema = z.strictObject({
  id: sourceIdSchema,
  type: z.enum(SOURCE_TYPES, '来源 type 只能是 screenshot / text / link / note'),
  ref: text(300, '来源引用'),
  author: z
    .string()
    .trim()
    .max(80, '作者不能超过 80 个字符')
    .nullable()
    .default(null),
  capturedAt: calendarDateSchema.nullable().default(null),
  files: z.array(imagePathSchema).max(50, '单个来源最多 50 个文件').default([]),
});

export const metaSchema = z.strictObject({
  generatedBy: z.enum(META_GENERATED_BY, 'meta.generatedBy 只能是 pc-ai / app / agent'),
  generatedAt: calendarDateSchema,
  license: text(40, 'license'),
});

/**
 * Trip Pack v1 结构契约（不含引用完整性、唯一性、图片存在性等语义校验；
 * 语义校验由 validateTripPack 完成）。
 */
export const tripPackSchema = z.strictObject({
  schemaVersion: z.literal(TRIP_PACK_SCHEMA_VERSION),
  revision: z.number().int('revision 必须是整数').min(1, 'revision 从 1 开始'),
  trip: tripSchema,
  city: citySchema,
  pois: z.array(poiSchema).max(500, 'POI 最多 500 个').default([]),
  days: z.array(daySchema).max(366, '天数最多 366').default([]),
  foods: z.array(foodSchema).max(500, '美食最多 500 条').default([]),
  guide: z.array(guideSectionSchema).max(100, '指南最多 100 节').default([]),
  sources: z.array(sourceSchema).max(300, '来源最多 300 条').default([]),
  meta: metaSchema,
});

export type Trip = z.infer<typeof tripSchema>;
export type City = z.infer<typeof citySchema>;
export type Poi = z.infer<typeof poiSchema>;
export type Transit = z.infer<typeof transitSchema>;
export type DayItem = z.infer<typeof dayItemSchema>;
export type Day = z.infer<typeof daySchema>;
export type Food = z.infer<typeof foodSchema>;
export type GuideBlock = z.infer<typeof guideBlockSchema>;
export type GuideSection = z.infer<typeof guideSectionSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Meta = z.infer<typeof metaSchema>;
export type TripPack = z.infer<typeof tripPackSchema>;

export type PoiCategory = (typeof POI_CATEGORIES)[number];
export type TransitMode = (typeof TRANSIT_MODES)[number];
export type TripStatus = (typeof TRIP_STATUSES)[number];
export type SourceType = (typeof SOURCE_TYPES)[number];
