/**
 * 本地图库覆盖层：保存用户投喂的文章草稿，并与随包快照合并成新的搜索快照。
 * 纯函数优先，便于在 Node 单测里验证；App 端由 graph-search 在模块初始化时加载。
 */
import type {
  GraphBaseArea,
  GraphCity,
  GraphFood,
  GraphRoute,
  GraphSnapshot,
  GraphStop,
} from './graph-search';
import { LocalAgentError } from '../local-agent/errors';
import type { KeyValueStorage } from '../local-agent/storage';
import { UniKeyValueStorage } from '../local-agent/storage';

export const LOCAL_GRAPH_STORAGE_KEY = 'lvyou.graph.local-articles.v1';

export interface GraphEvidence {
  quote?: string;
  image?: number;
}

export interface DraftImage {
  index: number;
  label?: string;
  text?: string;
}

export interface DraftEntity {
  id: string;
  type: string;
  name: string;
  city?: string;
  district?: string;
  kinds?: string[];
  aliases?: string[];
  branch?: string;
  role?: string;
  brand?: string;
}

export interface DraftHierarchy {
  child: string;
  parent: string;
  relation: 'IN_AREA';
  evidence?: GraphEvidence;
}

export interface DraftTransit {
  mode?: string;
  minutes?: number | null;
}

export interface DraftStop {
  ref: string;
  order: number;
  arrive?: string;
  transit?: DraftTransit;
  note?: string;
  evidence?: GraphEvidence;
}

export interface DraftRoute {
  id: string;
  day: number;
  name?: string;
  note?: string;
  unresolvedStops?: unknown[];
  stops: DraftStop[];
  evidence?: GraphEvidence;
}

export interface DraftRecommendation {
  ref: string;
  dayPanel?: number | null;
  note?: string;
  evidence?: GraphEvidence;
}

export interface DraftRelation {
  src: string;
  dst: string;
  type: 'VIEWPOINT_OF' | 'IN_AREA' | 'IN_CITY' | 'IN_DISTRICT';
  props?: Record<string, unknown>;
  evidence?: GraphEvidence;
}

export interface DraftClaim {
  ref: string;
  field: string;
  value: string;
  evidence?: GraphEvidence;
}

export interface DraftArticle {
  id: string;
  sourceType: string;
  title: string;
  city: string;
  noteId?: string;
  url?: string;
  author?: string;
  publishedAt?: string;
  capturedAt?: string;
  stats?: Record<string, unknown>;
}

export interface LocalGraphDraft {
  article: DraftArticle;
  images: DraftImage[];
  entities: DraftEntity[];
  hierarchy: DraftHierarchy[];
  routes: DraftRoute[];
  recommendations: DraftRecommendation[];
  relations: DraftRelation[];
  claims: DraftClaim[];
}

export interface LocalArticleRecord {
  draft: LocalGraphDraft;
  addedAt: string;
}

export interface LocalGraphState {
  version: 1;
  articles: LocalArticleRecord[];
}

export interface GraphIndexEntity {
  id: string;
  type: string;
  name: string;
  city: string | null;
  district: string | null;
  kinds: string[];
  aliases: string[];
  branch?: string | null;
  role?: string | null;
  brand?: string | null;
}

export interface GraphIndexArticle {
  id: string;
  noteId: string | null;
  title: string;
  url: string | null;
  city: string | null;
  routeCount: number;
}

export interface GraphBaseIndex {
  generatedAt?: string;
  articles: GraphIndexArticle[];
  entities: GraphIndexEntity[];
  hierarchy: Array<{ child: string; parent: string }>;
  claims: Array<{ ref: string; value: string }>;
}

export interface LocalGraphContext {
  articles: GraphIndexArticle[];
  entities: GraphIndexEntity[];
  hierarchy: Array<{ child: string; parent: string }>;
  claims: Array<{ ref: string; value: string }>;
}

export interface LocalGraphCommitResult {
  ok: true;
  duplicate: boolean;
  articleId: string;
  routeCount: number;
  generatedAt: string;
  stats: Record<string, number>;
}

export interface LocalGraphLookup {
  articleId: string;
  title: string;
  routeCount: number;
  source: 'base' | 'local';
}

const ENTITY_TYPES = new Set(['city', 'district', 'area', 'spot', 'food']);
const RELATION_TYPES = new Set(['VIEWPOINT_OF', 'IN_AREA', 'IN_CITY', 'IN_DISTRICT']);

function invalid(message: string): never {
  throw new LocalAgentError('PACK_INVALID', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string, max = 1000): string {
  if (typeof value !== 'string') invalid(`${label} 必须是字符串`);
  const trimmed = value.trim();
  if (!trimmed) invalid(`${label} 不能为空`);
  if (trimmed.length > max) invalid(`${label} 过长`);
  return trimmed;
}

function optionalString(value: unknown, label: string, max = 1000): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalid(`${label} 必须是字符串`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) invalid(`${label} 过长`);
  return trimmed;
}

function optionalStringList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid(`${label} 必须是字符串数组`);
  if (value.length > 60) invalid(`${label} 项数过多`);
  return value.map((item, index) => {
    if (typeof item !== 'string') invalid(`${label}[${index}] 必须是字符串`);
    return item.trim();
  }).filter(Boolean);
}

function positiveInteger(value: unknown, label: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    invalid(`${label} 必须是正整数`);
  }
  return value as number;
}

function evidence(
  value: unknown,
  label: string,
  imageIndexes: ReadonlySet<number>,
): GraphEvidence | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) invalid(`${label} 必须是对象`);
  const quote = optionalString(value.quote, `${label}.quote`, 1600);
  let image: number | undefined;
  if (value.image !== undefined && value.image !== null) {
    image = positiveInteger(value.image, `${label}.image`);
    if (!imageIndexes.has(image)) invalid(`${label}.image 引用了不存在的图片序号 ${image}`);
  }
  if (!quote && image === undefined) return undefined;
  return { ...(quote ? { quote } : {}), ...(image !== undefined ? { image } : {}) };
}

function normalizeTransit(value: unknown, label: string): DraftTransit | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) invalid(`${label} 必须是对象`);
  const mode = optionalString(value.mode, `${label}.mode`, 40);
  let minutes: number | null | undefined;
  if (value.minutes !== undefined && value.minutes !== null) {
    if (typeof value.minutes !== 'number' || !Number.isFinite(value.minutes) || value.minutes < 0) {
      invalid(`${label}.minutes 必须是非负数`);
    }
    minutes = value.minutes;
  }
  if (!mode && minutes === undefined) return undefined;
  return { ...(mode ? { mode } : {}), ...(minutes !== undefined ? { minutes } : {}) };
}

function normalizeImages(value: unknown, allowed?: readonly number[]): DraftImage[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid('images 必须是数组');
  const allowedSet = allowed ? new Set(allowed) : null;
  const seen = new Set<number>();
  return value.map((item, index) => {
    if (!isRecord(item)) invalid(`images[${index}] 必须是对象`);
    const imageIndex = positiveInteger(item.index, `images[${index}].index`);
    if (seen.has(imageIndex)) invalid(`模型重复输出了图片序号 ${imageIndex}`);
    if (allowedSet && !allowedSet.has(imageIndex)) {
      invalid(`模型引用了不存在的图片序号 ${imageIndex}`);
    }
    seen.add(imageIndex);
    const label = optionalString(item.label, `images[${index}].label`, 200);
    const text = optionalString(item.text, `images[${index}].text`, 4000);
    return {
      index: imageIndex,
      ...(label ? { label } : {}),
      ...(text ? { text } : {}),
    };
  });
}

function normalizeEntities(
  value: unknown,
  baseIndex: GraphBaseIndex,
  localArticles: readonly LocalArticleRecord[],
): DraftEntity[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid('entities 必须是数组');
  const existingIds = new Set(baseIndex.entities.map((entity) => entity.id));
  const existingCityNames = new Set(
    baseIndex.entities.filter((entity) => entity.type === 'city').map((entity) => entity.name),
  );
  for (const record of localArticles) {
    for (const entity of record.draft.entities) {
      existingIds.add(entity.id);
      if (entity.type === 'city') existingCityNames.add(entity.name);
    }
  }
  const rawEntities = value.map((item, index) => {
    if (!isRecord(item)) invalid(`entities[${index}] 必须是对象`);
    const id = requiredString(item.id, `entities[${index}].id`, 160);
    const type = requiredString(item.type, `entities[${index}].type`, 20);
    const name = requiredString(item.name, `entities[${index}].name`, 160);
    if (!ENTITY_TYPES.has(type)) invalid(`entities[${index}].type 不支持：${type}`);
    if (!id.startsWith(`${type}:`)) invalid(`实体 id 必须以 ${type}: 开头：${id}`);
    const city = optionalString(item.city, `entities[${index}].city`, 60);
    const district = optionalString(item.district, `entities[${index}].district`, 160);
    const branch = optionalString(item.branch, `entities[${index}].branch`, 100)
      ?? (type === 'food' && id.includes('@') ? id.slice(id.indexOf('@') + 1).trim() || undefined : undefined);
    return {
      id,
      type,
      name,
      ...(city ? { city } : {}),
      ...(district ? { district } : {}),
      kinds: optionalStringList(item.kinds, `entities[${index}].kinds`),
      aliases: optionalStringList(item.aliases, `entities[${index}].aliases`),
      ...(branch ? { branch } : {}),
      ...(optionalString(item.role, `entities[${index}].role`, 40)
        ? { role: optionalString(item.role, `entities[${index}].role`, 40) as string }
        : {}),
      ...(optionalString(item.brand, `entities[${index}].brand`, 100)
        ? { brand: optionalString(item.brand, `entities[${index}].brand`, 100) as string }
        : {}),
    };
  });
  const newIds = new Set<string>();
  for (const [index, entity] of rawEntities.entries()) {
    if (existingIds.has(entity.id)) invalid(`实体 id 冲突：${entity.id}`);
    if (newIds.has(entity.id)) invalid(`实体 id 冲突：${entity.id}`);
    newIds.add(entity.id);
    if (entity.type === 'city') {
      if (existingCityNames.has(entity.name)) invalid(`城市已存在，不能重复新增：${entity.name}`);
      if (rawEntities.slice(0, index).some((item) => item.type === 'city' && item.name === entity.name)) {
        invalid(`城市名称重复：${entity.name}`);
      }
    }
  }
  const cityNames = new Set(existingCityNames);
  for (const entity of rawEntities) if (entity.type === 'city') cityNames.add(entity.name);
  const knownIds = new Set([...existingIds, ...newIds]);
  for (const [index, entity] of rawEntities.entries()) {
    if (entity.type === 'city') continue;
    if (!entity.city) invalid(`新实体 ${entity.id} 缺少 city`);
    if (!cityNames.has(entity.city)) invalid(`新实体 ${entity.id} 的城市不存在：${entity.city}`);
    if (entity.district && !knownIds.has(entity.district)) {
      invalid(`entities[${index}].district 引用了不存在的实体：${entity.district}`);
    }
  }
  return rawEntities;
}

/**
 * 校验并规范化一份完整文章草稿。校验规则对齐 tools/graph/ingest.mjs 的领域约束，
 * 但只依赖内存中的基础索引与已有本地文章，不依赖 Node fs/SQLite。
 */
export function validateLocalGraphDraft(
  value: unknown,
  options: { baseIndex: GraphBaseIndex; localArticles: readonly LocalArticleRecord[] },
): LocalGraphDraft {
  if (!isRecord(value)) invalid('图库草稿必须是对象');
  const { baseIndex, localArticles } = options;
  const rawArticle = value.article;
  if (!isRecord(rawArticle)) invalid('article 必须是对象');
  const articleId = requiredString(rawArticle.id, 'article.id', 101);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,100}$/.test(articleId)) {
    invalid('article.id 只能包含字母、数字、下划线和连字符，长度 2-101');
  }
  const title = requiredString(rawArticle.title, 'article.title', 300);
  const sourceType = requiredString(rawArticle.sourceType, 'article.sourceType', 40);
  const city = requiredString(rawArticle.city, 'article.city', 60);
  const noteId = optionalString(rawArticle.noteId, 'article.noteId', 80);
  const url = optionalString(rawArticle.url, 'article.url', 1000);
  const author = optionalString(rawArticle.author, 'article.author', 120);
  const publishedAt = optionalString(rawArticle.publishedAt, 'article.publishedAt', 80);
  const capturedAt = optionalString(rawArticle.capturedAt, 'article.capturedAt', 80);
  if (rawArticle.stats !== undefined && rawArticle.stats !== null && !isRecord(rawArticle.stats)) {
    invalid('article.stats 必须是对象');
  }
  const existingArticleIds = new Set(baseIndex.articles.map((item) => item.id));
  const existingNoteIds = new Set(
    baseIndex.articles.map((item) => item.noteId).filter((item): item is string => Boolean(item)),
  );
  for (const record of localArticles) {
    existingArticleIds.add(record.draft.article.id);
    if (record.draft.article.noteId) existingNoteIds.add(record.draft.article.noteId);
  }
  if (existingArticleIds.has(articleId)) invalid(`文章 id 已存在：${articleId}`);
  if (noteId && existingNoteIds.has(noteId)) invalid(`这篇笔记已经入库：${noteId}`);

  const allowedImages = Array.isArray(value.images)
    ? value.images
        .map((item) => (isRecord(item) && Number.isInteger(item.index) ? (item.index as number) : null))
        .filter((item): item is number => item !== null)
    : [];
  const images = normalizeImages(value.images, allowedImages);
  const imageIndexes = new Set(images.map((image) => image.index));

  const entities = normalizeEntities(value.entities, baseIndex, localArticles);
  const existingEntityIds = new Set(baseIndex.entities.map((entity) => entity.id));
  const existingCityNames = new Set(
    baseIndex.entities.filter((entity) => entity.type === 'city').map((entity) => entity.name),
  );
  for (const record of localArticles) {
    for (const entity of record.draft.entities) {
      existingEntityIds.add(entity.id);
      if (entity.type === 'city') existingCityNames.add(entity.name);
    }
  }
  for (const entity of entities) {
    existingEntityIds.add(entity.id);
    if (entity.type === 'city') existingCityNames.add(entity.name);
  }
  if (!existingCityNames.has(city)) invalid(`article.city 不是已注册城市：${city}`);

  const existingHierarchy = new Set(
    [
      ...baseIndex.hierarchy.map((item) => `${item.child}|${item.parent}`),
      ...localArticles.flatMap((record) =>
        record.draft.hierarchy.map((item) => `${item.child}|${item.parent}`),
      ),
    ],
  );
  const hierarchyRaw = value.hierarchy ?? [];
  if (!Array.isArray(hierarchyRaw)) invalid('hierarchy 必须是数组');
  const hierarchy: DraftHierarchy[] = [];
  for (const [index, item] of hierarchyRaw.entries()) {
    if (!isRecord(item)) invalid(`hierarchy[${index}] 必须是对象`);
    const child = requiredString(item.child, `hierarchy[${index}].child`, 160);
    const parent = requiredString(item.parent, `hierarchy[${index}].parent`, 160);
    if (!existingEntityIds.has(child)) invalid(`hierarchy[${index}].child 引用了不存在的实体：${child}`);
    if (!existingEntityIds.has(parent)) invalid(`hierarchy[${index}].parent 引用了不存在的实体：${parent}`);
    if (child === parent) invalid(`hierarchy[${index}] 不能指向自身`);
    const relation = item.relation == null ? 'IN_AREA' : requiredString(item.relation, `hierarchy[${index}].relation`, 40);
    if (relation !== 'IN_AREA') invalid(`hierarchy[${index}].relation 只支持 IN_AREA`);
    const key = `${child}|${parent}`;
    if (existingHierarchy.has(key)) continue;
    existingHierarchy.add(key);
    hierarchy.push({
      child,
      parent,
      relation: 'IN_AREA',
      ...(evidence(item.evidence, `hierarchy[${index}].evidence`, imageIndexes)
        ? { evidence: evidence(item.evidence, `hierarchy[${index}].evidence`, imageIndexes)! }
        : {}),
    });
  }

  const rawRoutes = value.routes;
  if (!Array.isArray(rawRoutes) || rawRoutes.length === 0) invalid('routes 至少需要 1 条路线');
  const days = new Set<number>();
  const routes: DraftRoute[] = rawRoutes.map((item, routeIndex) => {
    if (!isRecord(item)) invalid(`routes[${routeIndex}] 必须是对象`);
    const id = requiredString(item.id, `routes[${routeIndex}].id`, 61);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(id)) invalid(`routes[${routeIndex}].id 不合法`);
    const day = positiveInteger(item.day, `routes[${routeIndex}].day`);
    if (days.has(day)) invalid(`routes 的 day 重复：${day}`);
    days.add(day);
    if (!Array.isArray(item.stops) || item.stops.length === 0) {
      invalid(`routes[${routeIndex}].stops 不能为空`);
    }
    const orders = new Set<number>();
    const stops: DraftStop[] = item.stops.map((rawStop, stopIndex) => {
      if (!isRecord(rawStop)) invalid(`routes[${routeIndex}].stops[${stopIndex}] 必须是对象`);
      const ref = requiredString(rawStop.ref, `routes[${routeIndex}].stops[${stopIndex}].ref`, 160);
      if (!existingEntityIds.has(ref)) {
        invalid(`routes[${routeIndex}].stops[${stopIndex}].ref 引用了不存在的实体：${ref}`);
      }
      const order = positiveInteger(rawStop.order, `routes[${routeIndex}].stops[${stopIndex}].order`);
      if (orders.has(order)) invalid(`routes[${routeIndex}] 的 stop.order 重复：${order}`);
      orders.add(order);
      const transit = normalizeTransit(rawStop.transit, `routes[${routeIndex}].stops[${stopIndex}].transit`);
      const stopEvidence = evidence(rawStop.evidence, `routes[${routeIndex}].stops[${stopIndex}].evidence`, imageIndexes);
      return {
        ref,
        order,
        ...(optionalString(rawStop.arrive, `routes[${routeIndex}].stops[${stopIndex}].arrive`, 80)
          ? { arrive: optionalString(rawStop.arrive, `routes[${routeIndex}].stops[${stopIndex}].arrive`, 80) as string }
          : {}),
        ...(transit ? { transit } : {}),
        ...(optionalString(rawStop.note, `routes[${routeIndex}].stops[${stopIndex}].note`, 500)
          ? { note: optionalString(rawStop.note, `routes[${routeIndex}].stops[${stopIndex}].note`, 500) as string }
          : {}),
        ...(stopEvidence ? { evidence: stopEvidence } : {}),
      };
    });
    const unresolvedStops =
      item.unresolvedStops === undefined || item.unresolvedStops === null
        ? undefined
        : Array.isArray(item.unresolvedStops)
          ? item.unresolvedStops
          : invalid(`routes[${routeIndex}].unresolvedStops 必须是数组`);
    const routeEvidence = evidence(item.evidence, `routes[${routeIndex}].evidence`, imageIndexes);
    return {
      id,
      day,
      stops,
      ...(optionalString(item.name, `routes[${routeIndex}].name`, 160)
        ? { name: optionalString(item.name, `routes[${routeIndex}].name`, 160) as string }
        : {}),
      ...(optionalString(item.note, `routes[${routeIndex}].note`, 500)
        ? { note: optionalString(item.note, `routes[${routeIndex}].note`, 500) as string }
        : {}),
      ...(unresolvedStops ? { unresolvedStops } : {}),
      ...(routeEvidence ? { evidence: routeEvidence } : {}),
    };
  });

  const recommendationRaw = value.recommendations ?? [];
  if (!Array.isArray(recommendationRaw)) invalid('recommendations 必须是数组');
  const recommendations: DraftRecommendation[] = recommendationRaw.map((item, index) => {
    if (!isRecord(item)) invalid(`recommendations[${index}] 必须是对象`);
    const ref = requiredString(item.ref, `recommendations[${index}].ref`, 160);
    if (!existingEntityIds.has(ref)) invalid(`recommendations[${index}].ref 引用了不存在的实体：${ref}`);
    const dayPanel =
      item.dayPanel === undefined || item.dayPanel === null
        ? undefined
        : positiveInteger(item.dayPanel, `recommendations[${index}].dayPanel`);
    const recEvidence = evidence(item.evidence, `recommendations[${index}].evidence`, imageIndexes);
    return {
      ref,
      ...(dayPanel !== undefined ? { dayPanel } : {}),
      ...(optionalString(item.note, `recommendations[${index}].note`, 500)
        ? { note: optionalString(item.note, `recommendations[${index}].note`, 500) as string }
        : {}),
      ...(recEvidence ? { evidence: recEvidence } : {}),
    };
  });

  const relationRaw = value.relations ?? [];
  if (!Array.isArray(relationRaw)) invalid('relations 必须是数组');
  const relations: DraftRelation[] = relationRaw.map((item, index) => {
    if (!isRecord(item)) invalid(`relations[${index}] 必须是对象`);
    const src = requiredString(item.src, `relations[${index}].src`, 160);
    const dst = requiredString(item.dst, `relations[${index}].dst`, 160);
    if (!existingEntityIds.has(src)) invalid(`relations[${index}].src 引用了不存在的实体：${src}`);
    if (!existingEntityIds.has(dst)) invalid(`relations[${index}].dst 引用了不存在的实体：${dst}`);
    const type = requiredString(item.type, `relations[${index}].type`, 40);
    if (!RELATION_TYPES.has(type)) invalid(`relations[${index}].type 不支持：${type}`);
    if (src === dst) invalid(`relations[${index}] 不能指向自身`);
    if (item.props !== undefined && item.props !== null && !isRecord(item.props)) {
      invalid(`relations[${index}].props 必须是对象`);
    }
    const relEvidence = evidence(item.evidence, `relations[${index}].evidence`, imageIndexes);
    return {
      src,
      dst,
      type: type as DraftRelation['type'],
      ...(isRecord(item.props) ? { props: item.props } : {}),
      ...(relEvidence ? { evidence: relEvidence } : {}),
    };
  });

  const claimRaw = value.claims ?? [];
  if (!Array.isArray(claimRaw)) invalid('claims 必须是数组');
  const claims: DraftClaim[] = claimRaw.map((item, index) => {
    if (!isRecord(item)) invalid(`claims[${index}] 必须是对象`);
    const ref = requiredString(item.ref, `claims[${index}].ref`, 160);
    if (!existingEntityIds.has(ref)) invalid(`claims[${index}].ref 引用了不存在的实体：${ref}`);
    const field = requiredString(item.field, `claims[${index}].field`, 80);
    const claimValue = requiredString(item.value, `claims[${index}].value`, 500);
    const claimEvidence = evidence(item.evidence, `claims[${index}].evidence`, imageIndexes);
    return {
      ref,
      field,
      value: claimValue,
      ...(claimEvidence ? { evidence: claimEvidence } : {}),
    };
  });

  return {
    article: {
      id: articleId,
      sourceType,
      title,
      city,
      ...(noteId ? { noteId } : {}),
      ...(url ? { url } : {}),
      ...(author ? { author } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(capturedAt ? { capturedAt } : {}),
      ...(isRecord(rawArticle.stats) ? { stats: rawArticle.stats } : {}),
    },
    images,
    entities,
    hierarchy,
    routes,
    recommendations,
    relations,
    claims,
  };
}

function toIndexEntity(entity: DraftEntity): GraphIndexEntity {
  return {
    id: entity.id,
    type: entity.type,
    name: entity.name,
    city: entity.city ?? null,
    district: entity.district ?? null,
    kinds: entity.kinds ?? [],
    aliases: entity.aliases ?? [],
    branch: entity.branch ?? null,
    role: entity.role ?? null,
    brand: entity.brand ?? null,
  };
}

/** 合并基础索引与本地草稿，供模型提示词与快照重建使用。 */
export function collectGraphContext(
  baseIndex: GraphBaseIndex,
  localArticles: readonly LocalArticleRecord[],
): LocalGraphContext {
  const entities: GraphIndexEntity[] = baseIndex.entities.map((entity) => ({
    ...entity,
    kinds: [...(entity.kinds ?? [])],
    aliases: [...(entity.aliases ?? [])],
  }));
  const hierarchy = baseIndex.hierarchy.map((item) => ({ ...item }));
  const hierarchyKeys = new Set(hierarchy.map((item) => `${item.child}|${item.parent}`));
  const claims = baseIndex.claims.map((item) => ({ ...item }));
  const articles: GraphIndexArticle[] = baseIndex.articles.map((item) => ({ ...item }));
  for (const record of localArticles) {
    for (const entity of record.draft.entities) entities.push(toIndexEntity(entity));
    for (const item of record.draft.hierarchy) {
      const key = `${item.child}|${item.parent}`;
      if (!hierarchyKeys.has(key)) {
        hierarchyKeys.add(key);
        hierarchy.push({ child: item.child, parent: item.parent });
      }
    }
    for (const item of record.draft.relations) {
      if (item.type !== 'IN_AREA') continue;
      const key = `${item.src}|${item.dst}`;
      if (!hierarchyKeys.has(key)) {
        hierarchyKeys.add(key);
        hierarchy.push({ child: item.src, parent: item.dst });
      }
    }
    for (const claim of record.draft.claims) claims.push({ ref: claim.ref, value: claim.value });
    articles.push({
      id: record.draft.article.id,
      noteId: record.draft.article.noteId ?? null,
      title: record.draft.article.title,
      url: record.draft.article.url ?? null,
      city: record.draft.article.city,
      routeCount: record.draft.routes.length,
    });
  }
  return { articles, entities, hierarchy, claims };
}

interface Maps {
  entities: Map<string, GraphIndexEntity>;
  parents: Map<string, string[]>;
  children: Map<string, string[]>;
  claims: Map<string, string[]>;
}

function buildMaps(context: LocalGraphContext): Maps {
  const entities = new Map(context.entities.map((entity) => [entity.id, entity]));
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const item of context.hierarchy) {
    if (!entities.has(item.child) || !entities.has(item.parent)) continue;
    const parentList = parents.get(item.child) ?? [];
    if (!parentList.includes(item.parent)) parentList.push(item.parent);
    parents.set(item.child, parentList);
    const childList = children.get(item.parent) ?? [];
    if (!childList.includes(item.child)) childList.push(item.child);
    children.set(item.parent, childList);
  }
  const claims = new Map<string, string[]>();
  const seen = new Map<string, Set<string>>();
  for (const claim of context.claims) {
    let values = claims.get(claim.ref);
    if (!values) {
      values = [];
      claims.set(claim.ref, values);
    }
    let seenValues = seen.get(claim.ref);
    if (!seenValues) {
      seenValues = new Set();
      seen.set(claim.ref, seenValues);
    }
    if (!seenValues.has(claim.value)) {
      seenValues.add(claim.value);
      values.push(claim.value);
    }
  }
  return { entities, parents, children, claims };
}

function areaChain(id: string, parents: Map<string, string[]>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    out.push(current);
    current = parents.get(current)?.[0];
  }
  return out;
}

function foodChain(id: string, maps: Maps): Set<string> {
  const out = new Set<string>();
  for (const parent of maps.parents.get(id) ?? []) {
    for (const item of areaChain(parent, maps.parents)) out.add(item);
  }
  return out;
}

function directAreaNames(id: string, maps: Maps): string[] {
  return (maps.parents.get(id) ?? [])
    .map((parent) => maps.entities.get(parent)?.name)
    .filter((name): name is string => Boolean(name));
}

function areaScopeIds(areaId: string, maps: Maps): Set<string> {
  const scope = new Set<string>([areaId]);
  const queue = [areaId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const child of maps.children.get(current) ?? []) {
      const entity = maps.entities.get(child);
      if (entity?.type === 'area' && !scope.has(child)) {
        scope.add(child);
        queue.push(child);
      }
    }
  }
  return scope;
}

function foodsInArea(areaId: string, maps: Maps): GraphIndexEntity[] {
  const scope = areaScopeIds(areaId, maps);
  return [...maps.entities.values()]
    .filter(
      (entity) =>
        entity.type === 'food' &&
        (maps.parents.get(entity.id) ?? []).some((parent) => scope.has(parent)),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

function foodView(entity: GraphIndexEntity, maps: Maps): GraphFood {
  return {
    id: entity.id,
    name: entity.name,
    branch: entity.branch ?? null,
    role: entity.role ?? null,
    kinds: [...entity.kinds],
    areas: directAreaNames(entity.id, maps),
    reason: '',
    inRouteArea: false,
    dayPanel: null,
    recNote: null,
    priority: 9,
  };
}

function foodsForLocalRoute(
  draft: LocalGraphDraft,
  route: DraftRoute,
  stops: GraphStop[],
  maps: Maps,
): GraphFood[] {
  const visited = new Set<string>();
  for (const stop of stops) {
    if (stop.type !== 'area') continue;
    for (const id of areaChain(stop.id, maps.parents)) visited.add(id);
  }
  const foods = new Map<string, GraphFood>();
  for (const rec of draft.recommendations) {
    if (rec.dayPanel !== route.day) continue;
    const entity = maps.entities.get(rec.ref);
    if (!entity || entity.type !== 'food') continue;
    const inRouteArea = [...foodChain(entity.id, maps)].some((id) => visited.has(id));
    foods.set(entity.id, {
      ...foodView(entity, maps),
      reason: inRouteArea
        ? `原文 Day${route.day} 吃什么`
        : `原文 Day${route.day} 吃什么（位置不在当日路线经过的片区）`,
      inRouteArea,
      dayPanel: route.day,
      recNote: rec.note ?? null,
      priority: inRouteArea ? 0 : 1,
    });
  }
  for (const entity of maps.entities.values()) {
    if (entity.type !== 'food' || foods.has(entity.id)) continue;
    const hit = [...foodChain(entity.id, maps)].find((id) => visited.has(id));
    if (!hit) continue;
    foods.set(entity.id, {
      ...foodView(entity, maps),
      reason: `位于当日经过区域（${maps.entities.get(hit)?.name ?? ''}）`,
      inRouteArea: true,
      dayPanel: null,
      recNote: null,
      priority: 2,
    });
  }
  return [...foods.values()].sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'zh-Hans-CN'),
  );
}

function stopHighlights(maps: Maps, id: string, limit: number): string[] {
  return (maps.claims.get(id) ?? []).slice(0, limit);
}

function buildLocalRoute(
  draft: LocalGraphDraft,
  route: DraftRoute,
  maps: Maps,
  addedAt: string,
): GraphRoute {
  const stops: GraphStop[] = route.stops.map((stop) => {
    const entity = maps.entities.get(stop.ref);
    if (!entity) invalid(`路线 ${route.id} 的站点不存在：${stop.ref}`);
    const transit = stop.transit?.mode
      ? { mode: stop.transit.mode, minutes: stop.transit.minutes ?? null }
      : null;
    return {
      order: stop.order,
      id: stop.ref,
      name: entity.name,
      type: entity.type,
      kinds: [...entity.kinds],
      arrive: stop.arrive ?? null,
      transit,
      note: stop.note ?? null,
      highlights: stopHighlights(maps, entity.id, 2),
      foodsHere:
        entity.type === 'area'
          ? foodsInArea(entity.id, maps).map((food) => ({
              name: food.name,
              branch: food.branch ?? null,
              areas: directAreaNames(food.id, maps),
            }))
          : [],
      consensus: 0,
    };
  });
  const foods = foodsForLocalRoute(draft, route, stops, maps);
  const article = draft.article;
  return {
    id: `route:${article.id}:${route.id}`,
    name: route.name ?? route.id,
    day: route.day,
    city: article.city,
    articleId: article.id,
    articleTitle: article.title,
    articleUrl: article.url ?? null,
    note: route.note ?? null,
    unresolvedStops: route.unresolvedStops ?? null,
    stops,
    foods,
    consensus: 0,
    transitMinutes: 0,
    addedAt,
  };
}

function cloneRoute(route: GraphRoute): GraphRoute {
  return {
    ...route,
    stops: route.stops.map((stop) => ({
      ...stop,
      kinds: [...stop.kinds],
      highlights: [...stop.highlights],
      transit: stop.transit ? { ...stop.transit } : null,
      foodsHere: stop.foodsHere.map((food) => ({ ...food, areas: [...food.areas] })),
    })),
    foods: route.foods.map((food) => ({
      ...food,
      kinds: [...food.kinds],
      areas: [...food.areas],
    })),
  };
}

/**
 * 以随包快照为基底，叠加本地投喂文章并重建搜索快照。
 * 只重算本地文章的路线卡与受影响城市的共识/美食聚合；没有本地文章时原样返回。
 */
export function buildMergedSnapshot(
  baseSnapshot: GraphSnapshot,
  baseIndex: GraphBaseIndex,
  localArticles: readonly LocalArticleRecord[],
): GraphSnapshot {
  if (localArticles.length === 0) return baseSnapshot;
  const context = collectGraphContext(baseIndex, localArticles);
  const maps = buildMaps(context);
  const routesByCity: Record<string, GraphRoute[]> = {};
  for (const [city, routes] of Object.entries(baseSnapshot.routes)) {
    routesByCity[city] = routes.map(cloneRoute);
  }
  for (const record of localArticles) {
    const city = record.draft.article.city;
    const list = routesByCity[city] ?? [];
    for (const route of record.draft.routes) {
      list.push(buildLocalRoute(record.draft, route, maps, record.addedAt));
    }
    routesByCity[city] = list;
  }

  const baseCityByName = new Map(baseSnapshot.cities.map((city) => [city.name, city]));
  const localArticleCountByCity = new Map<string, number>();
  for (const record of localArticles) {
    const city = record.draft.article.city;
    localArticleCountByCity.set(city, (localArticleCountByCity.get(city) ?? 0) + 1);
  }

  // 共识 = 同一城市内提到该站点的不同文章数 / 城市文章数（对齐 export-app）。
  for (const routes of Object.values(routesByCity)) {
    const stopArticles = new Map<string, Set<string>>();
    for (const route of routes) {
      const articleKey = route.articleId ?? route.id;
      for (const stop of route.stops) {
        const set = stopArticles.get(stop.id) ?? new Set<string>();
        set.add(articleKey);
        stopArticles.set(stop.id, set);
      }
    }
    for (const route of routes) {
      const city = route.city;
      const totalArticles =
        (baseCityByName.get(city)?.articleCount ?? 0) + (localArticleCountByCity.get(city) ?? 0);
      const denominator = Math.max(1, totalArticles);
      for (const stop of route.stops) {
        stop.consensus =
          Math.round(((stopArticles.get(stop.id)?.size ?? 0) / denominator) * 100) / 100;
      }
      route.consensus = route.stops.length
        ? Math.round(
            (route.stops.reduce((sum, stop) => sum + stop.consensus, 0) / route.stops.length) * 100,
          ) / 100
        : 0;
      route.transitMinutes = route.stops.reduce(
        (sum, stop) => sum + (stop.transit?.minutes ?? 0),
        0,
      );
    }
  }

  const cities: GraphCity[] = [];
  const cityNames = new Set([
    ...baseSnapshot.cities.map((city) => city.name),
    ...Object.keys(routesByCity),
  ]);
  for (const name of cityNames) {
    const routes = routesByCity[name] ?? [];
    cities.push({
      name,
      routeCount: routes.length,
      articleCount:
        (baseCityByName.get(name)?.articleCount ?? 0) + (localArticleCountByCity.get(name) ?? 0),
    });
  }

  const baseAreas: Record<string, GraphBaseArea[]> = {};
  for (const name of cityNames) {
    const routes = routesByCity[name] ?? [];
    const stopNames = new Set(routes.flatMap((route) => route.stops.map((stop) => stop.name)));
    baseAreas[name] = [...maps.entities.values()]
      .filter((entity) => entity.type === 'area' && entity.city === name)
      .map((entity) => ({ name: entity.name, foodCount: foodsInArea(entity.id, maps).length }))
      .filter((area) => area.foodCount > 0 && stopNames.has(area.name))
      .sort((a, b) => b.foodCount - a.foodCount || a.name.localeCompare(b.name, 'zh-Hans-CN'))
      .slice(0, 6);
  }

  const localRoutes = localArticles.reduce((sum, record) => sum + record.draft.routes.length, 0);
  const localEntities = localArticles.reduce((sum, record) => sum + record.draft.entities.length, 0);
  const localImages = localArticles.reduce((sum, record) => sum + record.draft.images.length, 0);
  const localClaims = localArticles.reduce((sum, record) => sum + record.draft.claims.length, 0);
  const localHierarchy = localArticles.reduce((sum, record) => sum + record.draft.hierarchy.length, 0);
  const localEntityEdges = localArticles.reduce(
    (sum, record) =>
      sum +
      record.draft.entities.reduce(
        (total, entity) =>
          total + (entity.type !== 'city' && entity.city ? 1 : 0) + (entity.district ? 1 : 0),
        0,
      ),
    0,
  );
  const localRouteEdges = localArticles.reduce(
    (sum, record) =>
      sum +
      record.draft.routes.reduce(
        (total, route) =>
          total +
          1 +
          route.stops.length +
          record.draft.recommendations.filter((rec) => rec.dayPanel === route.day).length,
        0,
      ) +
      record.draft.relations.length,
    0,
  );
  const stats: Record<string, number> = { ...baseSnapshot.stats };
  stats.articles = (stats.articles ?? 0) + localArticles.length;
  stats.images = (stats.images ?? 0) + localImages;
  stats.routes = Object.values(routesByCity).reduce((sum, list) => sum + list.length, 0);
  stats.nodes = (stats.nodes ?? 0) + localArticles.length + localRoutes + localEntities;
  stats.edges = (stats.edges ?? 0) + localEntityEdges + localHierarchy + localRouteEdges;
  stats.claims = (stats.claims ?? 0) + localClaims;
  const localAddedAt = localArticles.map((record) => record.addedAt).sort();
  // App 的 JSCore 不支持 Array.prototype.at，使用下标取最新时间
  const generatedAt = localAddedAt[localAddedAt.length - 1] ?? baseSnapshot.generatedAt;

  return {
    generatedAt,
    stats,
    cities,
    routes: routesByCity,
    baseAreas,
  };
}

function defaultStorage(): KeyValueStorage | null {
  if (typeof uni === 'undefined') return null;
  return new UniKeyValueStorage();
}

function isArticleRecord(value: unknown): value is LocalArticleRecord {
  return (
    isRecord(value) &&
    typeof value.addedAt === 'string' &&
    isRecord(value.draft) &&
    isRecord(value.draft.article) &&
    typeof value.draft.article.id === 'string' &&
    Array.isArray(value.draft.routes)
  );
}

export function emptyLocalGraphState(): LocalGraphState {
  return { version: 1, articles: [] };
}

export function loadLocalGraphState(options: { storage?: KeyValueStorage } = {}): LocalGraphState {
  const storage = options.storage ?? defaultStorage();
  if (!storage) return emptyLocalGraphState();
  let raw: string | null;
  try {
    raw = storage.get(LOCAL_GRAPH_STORAGE_KEY);
  } catch {
    return emptyLocalGraphState();
  }
  if (!raw) return emptyLocalGraphState();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || !Array.isArray(parsed.articles)) return emptyLocalGraphState();
    return { version: 1, articles: parsed.articles.filter(isArticleRecord) };
  } catch {
    console.warn('[lvyou] 本地图库数据无法读取，已使用随包快照');
    return emptyLocalGraphState();
  }
}

export function saveLocalGraphState(
  state: LocalGraphState,
  options: { storage?: KeyValueStorage } = {},
): void {
  const storage = options.storage ?? defaultStorage();
  if (!storage) {
    throw new LocalAgentError('STORAGE', '当前环境无法保存本地图库');
  }
  storage.set(LOCAL_GRAPH_STORAGE_KEY, JSON.stringify(state));
}
