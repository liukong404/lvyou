/**
 * App 端“旅行搜索引擎”的查询层。
 * 数据来自后台图库导出的 graph-snapshot.json（tools/graph/export-app.mjs）。
 * 这里只做：关键词匹配 + 偏好/住宿/时间/共识打分 + 按天组合路线 + 选美食。
 */
import { shallowRef } from 'vue';
import rawSnapshot from '../data/graph-snapshot.json';

export interface GraphTransit {
  mode: string;
  minutes: number | null;
}

export interface GraphFoodHere {
  name: string;
  branch: string | null;
  areas: string[];
}

export interface GraphStop {
  order: number;
  id: string;
  name: string;
  type: string;
  kinds: string[];
  arrive: string | null;
  transit: GraphTransit | null;
  note: string | null;
  highlights: string[];
  foodsHere: GraphFoodHere[];
  consensus: number;
}

export interface GraphFood {
  id: string;
  name: string;
  branch: string | null;
  role: string | null;
  kinds: string[];
  areas: string[];
  reason: string;
  inRouteArea: boolean;
  dayPanel: number | null;
  recNote: string | null;
  priority: number;
}

export interface GraphRoute {
  id: string;
  name: string;
  day: number | null;
  city: string;
  articleId: string | null;
  articleTitle: string | null;
  note: string | null;
  unresolvedStops: unknown[] | null;
  stops: GraphStop[];
  foods: GraphFood[];
  consensus: number;
  transitMinutes: number;
}

export interface GraphCity {
  name: string;
  routeCount: number;
  articleCount: number;
}

export interface GraphBaseArea {
  name: string;
  foodCount: number;
}

export interface GraphSnapshot {
  generatedAt: string;
  stats: Record<string, number>;
  cities: GraphCity[];
  routes: Record<string, GraphRoute[]>;
  baseAreas: Record<string, GraphBaseArea[]>;
}

export interface GraphSearchInput {
  city: string;
  days: number;
  keyword: string;
  preferences: string[];
  base: string | null;
}

export interface GraphDayPlan {
  day: number;
  route: GraphRoute;
  foods: GraphFood[];
}

export interface GraphSearchResult {
  plan: GraphDayPlan[];
  candidateCount: number;
  cityRouteCount: number;
  keyword: string;
}

const graphSnapshotState = shallowRef<GraphSnapshot>(rawSnapshot as unknown as GraphSnapshot);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function normalizeTransit(value: unknown): GraphTransit | null {
  if (!isRecord(value) || typeof value.mode !== 'string') return null;
  return {
    mode: value.mode,
    minutes: typeof value.minutes === 'number' && Number.isFinite(value.minutes) ? value.minutes : null,
  };
}

function normalizeFoodHere(value: unknown): GraphFoodHere | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return {
    name: value.name,
    branch: stringOrNull(value.branch),
    areas: stringArray(value.areas),
  };
}

function normalizeStop(value: unknown, index: number): GraphStop | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const foodsHere = Array.isArray(value.foodsHere)
    ? value.foodsHere.map(normalizeFoodHere).filter((item): item is GraphFoodHere => item !== null)
    : [];
  return {
    order: typeof value.order === 'number' && Number.isFinite(value.order) ? value.order : index + 1,
    id: value.id,
    name: value.name,
    type: typeof value.type === 'string' ? value.type : 'spot',
    kinds: stringArray(value.kinds),
    arrive: stringOrNull(value.arrive),
    transit: normalizeTransit(value.transit),
    note: stringOrNull(value.note),
    highlights: stringArray(value.highlights),
    foodsHere,
    consensus:
      typeof value.consensus === 'number' && Number.isFinite(value.consensus) ? value.consensus : 0,
  };
}

function normalizeFood(value: unknown): GraphFood | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return {
    id: value.id,
    name: value.name,
    branch: stringOrNull(value.branch),
    role: stringOrNull(value.role),
    kinds: stringArray(value.kinds),
    areas: stringArray(value.areas),
    reason: typeof value.reason === 'string' ? value.reason : '',
    inRouteArea: value.inRouteArea === true,
    dayPanel: typeof value.dayPanel === 'number' && Number.isFinite(value.dayPanel) ? value.dayPanel : null,
    recNote: stringOrNull(value.recNote),
    priority: typeof value.priority === 'number' && Number.isFinite(value.priority) ? value.priority : 9,
  };
}

function normalizeRoute(value: unknown): GraphRoute | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.city !== 'string' ||
    !Array.isArray(value.stops) ||
    !Array.isArray(value.foods)
  ) {
    return null;
  }
  const stops = value.stops.map(normalizeStop);
  const foods = value.foods.map(normalizeFood);
  if (stops.some((stop) => stop === null) || foods.some((food) => food === null)) return null;
  return {
    id: value.id,
    name: value.name,
    day: typeof value.day === 'number' && Number.isFinite(value.day) ? value.day : null,
    city: value.city,
    articleId: stringOrNull(value.articleId),
    articleTitle: stringOrNull(value.articleTitle),
    note: stringOrNull(value.note),
    unresolvedStops: Array.isArray(value.unresolvedStops) ? value.unresolvedStops : null,
    stops: stops as GraphStop[],
    foods: foods as GraphFood[],
    consensus: typeof value.consensus === 'number' && Number.isFinite(value.consensus) ? value.consensus : 0,
    transitMinutes:
      typeof value.transitMinutes === 'number' && Number.isFinite(value.transitMinutes) ? value.transitMinutes : 0,
  };
}

function normalizeSnapshot(value: unknown): GraphSnapshot | null {
  if (
    !isRecord(value) ||
    typeof value.generatedAt !== 'string' ||
    !isRecord(value.stats) ||
    !Array.isArray(value.cities) ||
    !isRecord(value.routes) ||
    !isRecord(value.baseAreas)
  ) {
    return null;
  }
  const cities: GraphCity[] = [];
  for (const city of value.cities) {
    if (
      !isRecord(city) ||
      typeof city.name !== 'string' ||
      typeof city.routeCount !== 'number' ||
      typeof city.articleCount !== 'number'
    ) {
      return null;
    }
    cities.push({ name: city.name, routeCount: city.routeCount, articleCount: city.articleCount });
  }
  const routes: Record<string, GraphRoute[]> = {};
  for (const [city, rawRoutes] of Object.entries(value.routes)) {
    if (!Array.isArray(rawRoutes)) return null;
    const normalized = rawRoutes.map(normalizeRoute);
    if (normalized.some((route) => route === null)) return null;
    routes[city] = normalized as GraphRoute[];
  }
  const baseAreas: Record<string, GraphBaseArea[]> = {};
  for (const [city, rawAreas] of Object.entries(value.baseAreas)) {
    if (!Array.isArray(rawAreas)) return null;
    const normalized: GraphBaseArea[] = [];
    for (const area of rawAreas) {
      if (!isRecord(area) || typeof area.name !== 'string' || typeof area.foodCount !== 'number') return null;
      normalized.push({ name: area.name, foodCount: area.foodCount });
    }
    baseAreas[city] = normalized;
  }
  const stats: Record<string, number> = {};
  for (const [key, stat] of Object.entries(value.stats)) {
    if (typeof stat === 'number' && Number.isFinite(stat)) stats[key] = stat;
  }
  return {
    generatedAt: value.generatedAt,
    stats,
    cities,
    routes,
    baseAreas,
  };
}

/** 用网关返回的新快照替换本地内存快照；结构不合法时返回 false 并保留旧数据。 */
export function applyGraphSnapshot(value: unknown): boolean {
  const snapshot = normalizeSnapshot(value);
  if (!snapshot) return false;
  graphSnapshotState.value = snapshot;
  return true;
}

export function graphSnapshotGeneratedAt(): string {
  return graphSnapshotState.value.generatedAt;
}

export const GRAPH_PREFERENCES: Array<{ key: string; label: string }> = [
  { key: 'food', label: '美食' },
  { key: 'hotpot', label: '火锅' },
  { key: 'easy_pace', label: '少走路' },
  { key: 'family', label: '亲子' },
  { key: 'night_view', label: '夜景' },
  { key: 'photo_spot', label: '拍照' },
  { key: 'heritage_street', label: '老街' },
  { key: 'culture', label: '文化' },
  { key: 'park', label: '公园' },
];

const MODE_LABEL: Record<string, string> = {
  walk: '步行',
  bus: '公交',
  rail: '轻轨',
  subway: '地铁',
  ferry: '轮渡',
  taxi: '打车',
  car: '乘车',
};

export function transitLabel(transit: GraphTransit | null): string {
  if (!transit) return '';
  const mode = transit.mode === 'unspecified' ? '' : MODE_LABEL[transit.mode] ?? transit.mode;
  const mins = transit.minutes != null ? `${transit.minutes}分` : '';
  return [mode, mins].filter(Boolean).join(' ');
}

export function routeDisplayName(name: string): string {
  const trimmed = name.replace(/^Day\s*\d+\s*[：:·\-—]?\s*/i, '').trim();
  return trimmed || name;
}

/**
 * 来源标题可能自带 emoji，展示时去掉，保持界面只用图标表达语义。
 * 不用 `\p{Extended_Pictographic}`：旧版 Android System WebView（模拟器 4.87 基座）
 * 不认识 Unicode 属性转义，会在渲染阶段直接抛 SyntaxError。这里按码点手工过滤，
 * 只用 ES5 语法，保证老 WebView 也能运行。
 */
function stripEmoji(input: string): string {
  const out: string[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const codePoint = (code - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
        if (codePoint >= 0x1f000 && codePoint <= 0x1faff) {
          i += 1;
          continue;
        }
        out.push(input[i] ?? '', input[i + 1] ?? '');
        i += 1;
        continue;
      }
    }
    const inBmpEmojiRange =
      (code >= 0x2300 && code <= 0x23ff) ||
      (code >= 0x2600 && code <= 0x27bf) ||
      (code >= 0x2b00 && code <= 0x2bff) ||
      code === 0x200d ||
      code === 0x20e3 ||
      code === 0xfe0f;
    if (inBmpEmojiRange) continue;
    out.push(input[i] ?? '');
  }
  return out.join('');
}

export function displaySourceTitle(title: string | null | undefined): string {
  return stripEmoji(title ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function foodDisplayName(food: Pick<GraphFood, 'name' | 'branch'>): string {
  return food.branch ? `${food.name}（${food.branch}）` : food.name;
}

export function cities(): GraphCity[] {
  return graphSnapshotState.value.cities;
}

export function routesForCity(city: string): GraphRoute[] {
  return graphSnapshotState.value.routes[city] ?? [];
}

export function baseAreasForCity(city: string): GraphBaseArea[] {
  return graphSnapshotState.value.baseAreas[city] ?? [];
}

export function findRoute(routeId: string): GraphRoute | undefined {
  for (const list of Object.values(graphSnapshotState.value.routes)) {
    const hit = list.find((route) => route.id === routeId);
    if (hit) return hit;
  }
  return undefined;
}

export function popularRoutes(city: string): GraphRoute[] {
  return [...routesForCity(city)].sort(
    (a, b) => b.consensus - a.consensus || b.stops.length - a.stops.length || a.name.localeCompare(b.name, 'zh-CN'),
  );
}

function haystack(route: GraphRoute): string {
  const parts: string[] = [route.name, route.articleTitle ?? ''];
  for (const stop of route.stops) {
    parts.push(stop.name);
    parts.push(...(stop.highlights ?? []));
    for (const food of stop.foodsHere ?? []) parts.push(food.name);
  }
  for (const food of route.foods) {
    parts.push(food.name, food.branch ?? '', ...(food.areas ?? []));
  }
  return parts.join(' ');
}

function matchesKeyword(route: GraphRoute, keyword: string): boolean {
  const kw = keyword.trim();
  if (!kw) return true;
  const hay = haystack(route);
  return kw
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

function matchesTag(route: GraphRoute, tag: string): boolean {
  const kinds = new Set<string>();
  for (const stop of route.stops) for (const kind of stop.kinds) kinds.add(kind);
  switch (tag) {
    case 'food':
      return route.foods.length > 0;
    case 'hotpot':
      return route.foods.some((food) => food.kinds.includes('hotpot') || food.name.includes('火锅'));
    case 'night_view':
      return kinds.has('night_view');
    case 'family':
      return kinds.has('family') || kinds.has('zoo');
    case 'photo_spot':
      return [
        'photo_spot',
        'viewpoint',
        'landmark',
        'night_view',
        'scenic_area',
        'heritage_street',
        'heritage_trail',
        'heritage_architecture',
        'riverside',
      ].some((kind) => kinds.has(kind));
    case 'heritage_street':
      return ['heritage_street', 'heritage_trail', 'heritage_architecture'].some((kind) => kinds.has(kind));
    case 'culture':
      return ['culture', 'museum', 'heritage_architecture', 'heritage_street'].some((kind) => kinds.has(kind));
    case 'park':
      return kinds.has('park') || kinds.has('viewpoint');
    default:
      return kinds.has(tag);
  }
}

function routeScore(route: GraphRoute, input: GraphSearchInput): number {
  const prefs = input.preferences.filter((tag) => tag !== 'easy_pace');
  const covered = prefs.filter((tag) => matchesTag(route, tag)).length;
  const prefScore = prefs.length ? (covered / prefs.length) * 40 : 0;
  const consensusScore = route.consensus * 20;
  const foodScore = route.foods.length > 0 ? 15 : 0;
  const paceScore = Math.max(0, Math.min(1, 1 - route.transitMinutes / 360)) * 10;
  let baseScore = 0;
  if (input.base) {
    const base = input.base;
    const hit = route.stops.some((stop) => stop.name === base) || route.foods.some((food) => food.areas.includes(base));
    if (hit) baseScore = 5;
  }
  return prefScore + consensusScore + foodScore + paceScore + baseScore;
}

function scoreCombination(routes: GraphRoute[], input: GraphSearchInput): number {
  let score = routes.reduce((sum, route) => sum + routeScore(route, input), 0);
  const counts = new Map<string, number>();
  for (const route of routes) {
    for (const stop of route.stops) counts.set(stop.id, (counts.get(stop.id) ?? 0) + 1);
  }
  for (const count of counts.values()) {
    if (count > 1) score -= (count - 1) * 8;
  }
  return score;
}

export function foodsForDay(route: GraphRoute, preferences: string[]): GraphFood[] {
  const wantsHotpot = preferences.includes('hotpot');
  return [...route.foods]
    .sort((a, b) => {
      if (wantsHotpot) {
        const ah = a.kinds.includes('hotpot') || a.name.includes('火锅') ? 0 : 1;
        const bh = b.kinds.includes('hotpot') || b.name.includes('火锅') ? 0 : 1;
        if (ah !== bh) return ah - bh;
      }
      return (a.priority ?? 9) - (b.priority ?? 9) || a.name.localeCompare(b.name, 'zh-Hans-CN');
    })
    .slice(0, 3);
}

export function searchGraphRoutes(input: GraphSearchInput): GraphSearchResult {
  const keyword = input.keyword.trim();
  const cityRoutes = routesForCity(input.city);
  const matched = cityRoutes.filter((route) => matchesKeyword(route, keyword));
  const days = Math.max(1, Math.min(7, Math.floor(input.days)));
  const candidates = keyword ? matched : cityRoutes;
  if (!candidates.length) {
    return { plan: [], candidateCount: 0, cityRouteCount: cityRoutes.length, keyword };
  }
  const dayCount = Math.min(days, candidates.length);
  const width = 48;
  let states: GraphRoute[][] = [[]];
  for (let d = 0; d < dayCount; d++) {
    const next: Array<{ routes: GraphRoute[]; score: number }> = [];
    for (const state of states) {
      for (const route of candidates) {
        if (state.includes(route)) continue;
        const routes = [...state, route];
        next.push({ routes, score: scoreCombination(routes, input) });
      }
    }
    next.sort((a, b) => b.score - a.score);
    states = next.slice(0, width).map((item) => item.routes);
  }
  const best = states[0] ?? [];
  return {
    plan: best.map((route, index) => ({
      day: index + 1,
      route,
      foods: foodsForDay(route, input.preferences),
    })),
    candidateCount: matched.length,
    cityRouteCount: cityRoutes.length,
    keyword,
  };
}
