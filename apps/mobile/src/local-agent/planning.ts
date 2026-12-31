import { listCities } from '@lvyou/core';
import {
  baseAreasForCity,
  cities,
  foodsForDay,
  routesForCity,
  searchGraphRoutes,
} from '../services/graph-search';
import type { GraphFood, GraphRoute, GraphStop, GraphTransit } from '../services/graph-search';

export interface LocalPlanStop {
  order: number;
  id: string;
  name: string;
  type: string;
  kinds: string[];
  arrive: string | null;
  transit: GraphTransit | null;
  note: string | null;
  highlights: string[];
  foodsHere: Array<{ name: string; branch: string | null; areas: string[] }>;
}

export interface LocalPlanFood {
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
}

export interface LocalPlanDay {
  day: number;
  routeId: string;
  routeName: string;
  sourceArticleId: string | null;
  sourceArticleTitle: string | null;
  sourceArticleUrl: string | null;
  sourceDay: number | null;
  note: string | null;
  unresolvedStops: unknown[] | null;
  stops: LocalPlanStop[];
  foods: LocalPlanFood[];
}

export interface LocalRoutePlan {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
  dayList: LocalPlanDay[];
}

export interface LocalPlanSpec {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
}

export type LocalPlanResult =
  | {
      type: 'route-plan';
      answer: string;
      spec: LocalPlanSpec;
      iterations: unknown[];
      best: unknown;
      plan: LocalRoutePlan;
    }
  | { type: 'text'; answer: string };

const PREFERENCE_RULES: Array<[RegExp, string]> = [
  [/美食|好吃|吃/, 'food'],
  [/火锅/, 'hotpot'],
  [/少走|不累|轻松|慢/, 'easy_pace'],
  [/亲子|带娃|孩子|动物园|熊猫/, 'family'],
  [/夜景|晚上|灯光/, 'night_view'],
  [/拍照|打卡|出片/, 'photo_spot'],
  [/老街|古镇|步道/, 'heritage_street'],
  [/文化|博物馆|历史|会馆/, 'culture'],
  [/公园|登高|俯瞰/, 'park'],
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function detectCity(prompt: string, graphCities: string[]): { mentioned: string | null; covered: boolean } {
  const candidates = new Map<string, string>();
  for (const city of graphCities) candidates.set(city, city);
  for (const city of listCities()) {
    if (!candidates.has(city.name)) candidates.set(city.name, city.name);
    if (!candidates.has(city.fullName)) candidates.set(city.fullName, city.name);
  }
  const matches = [...candidates.keys()]
    .filter((name) => name && prompt.includes(name))
    .sort((a, b) => b.length - a.length);
  const mentioned = matches[0] ? candidates.get(matches[0]) ?? null : null;
  return { mentioned, covered: mentioned != null && graphCities.includes(mentioned) };
}

function noCityAnswer(city: string): string {
  return `图库还没有「${city}」的路线。`;
}

function parsePreferences(prompt: string): string[] {
  const wants = new Set<string>();
  for (const [pattern, tag] of PREFERENCE_RULES) {
    if (pattern.test(prompt)) wants.add(tag);
  }
  if (wants.has('hotpot')) wants.add('food');
  return [...wants];
}

function parseBase(prompt: string, city: string): string | null {
  const areas = [
    ...new Set([
      ...baseAreasForCity(city).map((area) => area.name),
      ...routesForCity(city).flatMap((route) =>
        route.stops.filter((stop) => stop.type === 'area').map((stop) => stop.name),
      ),
    ]),
  ];
  if (!areas.length) return null;
  const index = prompt.search(/住(?:在|宿)?/);
  if (index >= 0) {
    const tail = prompt.slice(index);
    const hit = areas.find((area) => tail.includes(area));
    if (hit) return hit;
  }
  return areas.find((area) => prompt.includes(area)) ?? null;
}

function toPlanStop(stop: GraphStop): LocalPlanStop {
  return {
    order: stop.order,
    id: stop.id,
    name: stop.name,
    type: stop.type,
    kinds: stop.kinds,
    arrive: stop.arrive,
    transit: stop.transit,
    note: stop.note,
    highlights: stop.highlights.slice(0, 2),
    foodsHere: stop.foodsHere.map((food) => ({ ...food })),
  };
}

function toPlanFood(food: GraphFood): LocalPlanFood {
  return {
    id: food.id,
    name: food.name,
    branch: food.branch,
    role: food.role,
    kinds: food.kinds,
    areas: food.areas,
    reason: food.reason,
    inRouteArea: food.inRouteArea,
    dayPanel: food.dayPanel,
    recNote: food.recNote,
  };
}

function toPlanDay(
  day: number,
  route: GraphRoute,
  foods: GraphFood[],
): LocalPlanDay {
  return {
    day,
    routeId: route.id,
    routeName: route.name,
    sourceArticleId: route.articleId,
    sourceArticleTitle: route.articleTitle,
    sourceArticleUrl: route.articleUrl,
    sourceDay: route.day,
    note: route.note,
    unresolvedStops: route.unresolvedStops,
    stops: route.stops.map(toPlanStop),
    foods: foods.map(toPlanFood),
  };
}

function planAnswer(plan: LocalRoutePlan): string {
  const days = plan.dayList
    .map((day) => {
      const foods = day.foods
        .slice(0, 2)
        .map((food) => (food.branch ? `${food.name}（${food.branch}）` : food.name))
        .join('、');
      return `Day${day.day} ${day.routeName}${foods ? `，可吃${foods}` : ''}`;
    })
    .join('；');
  return `从图库路线里排了 ${plan.days} 天方案：${days}。`;
}

/**
 * 本地确定性路线规划：城市/天数/住宿/偏好解析 + graph-search 打分。
 * 不调用模型，也不访问网络。
 */
export function planLocalRoutes(input: string): LocalPlanResult {
  const prompt = input.trim();
  if (!prompt) return { type: 'text', answer: '请描述目的地和天数。' };
  const graphCities = cities().map((city) => city.name);
  if (!graphCities.length) {
    return { type: 'text', answer: '图库还没有路线。' };
  }
  const detected = detectCity(prompt, graphCities);
  if (detected.mentioned && !detected.covered) {
    return { type: 'text', answer: noCityAnswer(detected.mentioned) };
  }
  const fallback = graphCities.includes('重庆') ? '重庆' : graphCities[0]!;
  const city = detected.covered && detected.mentioned ? detected.mentioned : fallback;

  const dayMatch = /(\d+)\s*天/.exec(prompt);
  const days = clamp(dayMatch?.[1] ? Math.trunc(Number(dayMatch[1])) : 3, 1, 7);
  const base = parseBase(prompt, city);
  const preferences = parsePreferences(prompt);
  const result = searchGraphRoutes({ city, days, keyword: '', preferences, base });
  if (!result.plan.length) {
    return { type: 'text', answer: `图库暂时没有可用的「${city}」路线。` };
  }
  const plan: LocalRoutePlan = {
    city,
    days: Math.min(days, result.plan.length),
    base,
    preferences,
    dayList: result.plan.map((day) =>
      toPlanDay(day.day, day.route, foodsForDay(day.route, preferences)),
    ),
  };
  return {
    type: 'route-plan',
    answer: planAnswer(plan),
    spec: { city, days: plan.days, base, preferences },
    iterations: [],
    best: null,
    plan,
  };
}
