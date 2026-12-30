/**
 * Trip Pack v1 的类型。所有类型均由 zod schema 推导（单一事实源），
 * 这里只做稳定的类型出口，避免使用方直接依赖 zod 的推导细节。
 */
export type {
  City,
  Day,
  DayItem,
  Food,
  GuideBlock,
  GuideSection,
  Meta,
  Poi,
  PoiCategory,
  Source,
  SourceType,
  Transit,
  TransitMode,
  Trip,
  TripPack,
  TripStatus,
} from './schema.js';
