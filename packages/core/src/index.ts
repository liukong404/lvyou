export {
  CHINA_LAT_RANGE,
  CHINA_LNG_RANGE,
  META_GENERATED_BY,
  POI_CATEGORIES,
  SOURCE_TYPES,
  TRANSIT_MODES,
  TRIP_PACK_SCHEMA_VERSION,
  TRIP_STATUSES,
  calendarDateSchema,
  citySchema,
  dayItemSchema,
  daySchema,
  foodSchema,
  guideBlockSchema,
  guideSectionSchema,
  imagePathSchema,
  isValidCalendarDate,
  isValidImagePath,
  isValidTime,
  metaSchema,
  poiSchema,
  sourceSchema,
  transitSchema,
  tripIdSchema,
  tripPackSchema,
  tripSchema,
} from './schema.js';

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

export { validateTripPack } from './validate.js';
export type {
  IssueSeverity,
  TripPackSummary,
  TripPackValidationResult,
  ValidateTripPackOptions,
  ValidationIssue,
  ValidationIssueCode,
} from './validate.js';

export { PACK_LIMITS } from './limits.js';
export type { PackLimits } from './limits.js';

export { gcj02ToWgs84 } from './geo.js';

export {
  FootprintIndexError,
  buildFootprintIndex,
  getNationalMapCities,
  getProvinceView,
  groupByProvince,
} from './map-index.js';
export type {
  CityFootprint,
  FootprintCity,
  FootprintIndex,
  FootprintIndexErrorCode,
  FootprintStats,
  FootprintTrip,
  ProvinceFootprint,
} from './map-index.js';

export { mapManifestSchema, validateMapManifest } from './map-manifest.js';
export type {
  MapManifest,
  MapManifestIssue,
  MapManifestValidationResult,
} from './map-manifest.js';

export {
  CITY_DICTIONARY,
  CITY_DICTIONARY_META,
  getCityByAdminCode,
  hasCityAdminCode,
  listCities,
  listCitiesByProvince,
  listProvinces,
  searchCities,
} from './city-registry.js';
export type { CityDictionaryEntry, CityDictionaryMeta } from './city-types.js';

export { projectPoints } from './projection.js';
export type { ProjectedPoint, ProjectionPoint, ProjectionResult } from './projection.js';

export { diffTripPacks } from './trip-diff.js';
export type {
  TripPackDiff,
  TripPackDiffAction,
  TripPackDifference,
  TripPackDiffKind,
} from './trip-diff.js';
