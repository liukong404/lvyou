import type { Food, Poi, PoiCategory, TripPack } from '@lvyou/core';
import { todayIso } from './date';

export type DraftPoiPatch = Partial<
  Pick<Poi, 'name' | 'cat' | 'district' | 'ticket' | 'hours' | 'intro' | 'tips'>
>;
export type DraftFoodPatch = Partial<Pick<Food, 'name' | 'price' | 'review'>>;

function clonePack(pack: TripPack): TripPack {
  return JSON.parse(JSON.stringify(pack)) as TripPack;
}

function nextId(prefix: string, ids: Iterable<string>): string {
  const used = new Set(ids);
  let index = 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function ensureLocalSource(pack: TripPack): string {
  const existing = pack.sources[0]?.id;
  if (existing) return existing;
  const id = nextId('s-local-', pack.sources.map((source) => source.id));
  pack.sources.push({
    id,
    type: 'note',
    ref: 'App 内手动补充',
    author: 'lvyou',
    capturedAt: todayIso(),
    files: [],
  });
  return id;
}

/** 新增地点；无来源时创建一条真实标注的本地补充来源，不冒充外部笔记。 */
export function addDraftPoi(
  pack: TripPack,
  input: { name: string; cat: PoiCategory },
): TripPack {
  const next = clonePack(pack);
  const name = input.name.trim();
  if (!name) return next;
  const sourceId = ensureLocalSource(next);
  const id = nextId('p', next.pois.map((poi) => poi.id));
  next.pois.push({
    id,
    name,
    cat: input.cat,
    district: null,
    geo: 'unknown',
    lng: null,
    lat: null,
    ticket: null,
    hours: null,
    intro: null,
    tips: null,
    photo: null,
    tags: [],
    sourceId,
  });
  return next;
}

export function updateDraftPoi(pack: TripPack, poiId: string, patch: DraftPoiPatch): TripPack {
  const next = clonePack(pack);
  const poi = next.pois.find((item) => item.id === poiId);
  if (!poi) return next;
  Object.assign(poi, patch);
  return next;
}

/** 移除地点会同时清理路线引用；美食保留为未关联条目，避免静默删除用户内容。 */
export function removeDraftPoi(pack: TripPack, poiId: string): TripPack {
  const next = clonePack(pack);
  next.pois = next.pois.filter((poi) => poi.id !== poiId);
  for (const day of next.days) {
    day.items = day.items.filter((item) => item.poiId !== poiId);
  }
  for (const food of next.foods) {
    if (food.poiId === poiId) food.poiId = null;
  }
  return next;
}

export function addDraftDayItem(pack: TripPack, dayIndex: number, poiId: string): TripPack {
  const next = clonePack(pack);
  const day = next.days.find((item) => item.index === dayIndex);
  if (!day || !next.pois.some((poi) => poi.id === poiId)) return next;
  day.items.push({ poiId, time: null, transit: null });
  return next;
}

export function removeDraftDayItem(pack: TripPack, dayIndex: number, itemIndex: number): TripPack {
  const next = clonePack(pack);
  const day = next.days.find((item) => item.index === dayIndex);
  if (!day || itemIndex < 0 || itemIndex >= day.items.length) return next;
  day.items.splice(itemIndex, 1);
  return next;
}

export function moveDraftDayItem(
  pack: TripPack,
  dayIndex: number,
  itemIndex: number,
  delta: -1 | 1,
): TripPack {
  const next = clonePack(pack);
  const day = next.days.find((item) => item.index === dayIndex);
  if (!day) return next;
  const target = itemIndex + delta;
  if (itemIndex < 0 || target < 0 || target >= day.items.length) return next;
  const [moving] = day.items.splice(itemIndex, 1);
  if (!moving) return next;
  day.items.splice(target, 0, moving);
  return next;
}

export function setDraftDayItemTime(
  pack: TripPack,
  dayIndex: number,
  itemIndex: number,
  time: string | null,
): TripPack {
  const next = clonePack(pack);
  const day = next.days.find((item) => item.index === dayIndex);
  const item = day?.items[itemIndex];
  if (!item) return next;
  item.time = time;
  return next;
}

export function removeDraftFood(pack: TripPack, foodIndex: number): TripPack {
  const next = clonePack(pack);
  if (foodIndex >= 0 && foodIndex < next.foods.length) next.foods.splice(foodIndex, 1);
  return next;
}

export function addDraftFood(pack: TripPack, poiId: string): TripPack {
  const next = clonePack(pack);
  const poi = next.pois.find((item) => item.id === poiId);
  if (!poi || poi.cat !== 'food' || next.foods.some((food) => food.poiId === poiId)) return next;
  next.foods.push({
    poiId,
    name: poi.name,
    dishes: [],
    price: null,
    review: null,
    photo: null,
    sourceId: poi.sourceId,
  });
  return next;
}

export function updateDraftFood(
  pack: TripPack,
  foodIndex: number,
  patch: DraftFoodPatch,
): TripPack {
  const next = clonePack(pack);
  const food = next.foods[foodIndex];
  if (!food) return next;
  Object.assign(food, patch);
  return next;
}

export function updateDraftTripMeta(
  pack: TripPack,
  patch: Partial<Pick<TripPack['trip'], 'title' | 'startDate' | 'endDate'>>,
): TripPack {
  const next = clonePack(pack);
  Object.assign(next.trip, patch);
  return next;
}
