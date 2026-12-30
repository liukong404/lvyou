import type { Food, Poi, TripPack } from '@lvyou/core';
import { CITY_DICTIONARY, buildFootprintIndex } from '@lvyou/core';
import type { FootprintIndex } from '@lvyou/core';
import type { StoredTrip } from './types';
import { inclusiveDays } from '../utils/date';

export interface DashboardStats {
  litCityCount: number;
  plannedCityCount: number;
  tripCount: number;
  travelDays: number;
  checkinCount: number;
}

export interface SpotCard {
  poi: Poi;
  tripId: string;
  tripCount: number;
  sourceLabel: string;
}

export interface FoodCard {
  food: Food;
  tripId: string;
  tripCount: number;
  sourceLabel: string;
}

function tripKey(trips: readonly StoredTrip[]): FootprintIndex {
  return buildFootprintIndex(
    CITY_DICTIONARY,
    trips.map((trip) => ({
      id: trip.pack.trip.id,
      cityAdminCode: trip.pack.city.adminCode,
      status: trip.pack.trip.status,
      pois: trip.pack.pois.map((poi) => ({ id: poi.id, cat: poi.cat })),
      foods: trip.pack.foods.map((food) => ({ poiId: food.poiId, name: food.name })),
    })),
  );
}

export function buildIndex(trips: readonly StoredTrip[]): FootprintIndex {
  return tripKey(trips);
}

export function dashboardStats(
  trips: readonly StoredTrip[],
  checkins: Record<string, Record<string, string>>,
): DashboardStats {
  const index = tripKey(trips);
  let travelDays = 0;
  for (const trip of trips) {
    if (trip.pack.trip.status === 'completed') {
      travelDays += inclusiveDays(trip.pack.trip.startDate, trip.pack.trip.endDate);
    }
  }
  const checkinCount = Object.values(checkins).reduce((sum, items) => sum + Object.keys(items).length, 0);
  return {
    litCityCount: index.stats.litCityCount,
    plannedCityCount: index.stats.plannedCityCount,
    tripCount: index.stats.tripCount,
    travelDays,
    checkinCount,
  };
}

export function sourceLabel(pack: TripPack, sourceId: string): string {
  const source = pack.sources.find((item) => item.id === sourceId);
  if (!source) return '本地记录';
  if (source.type === 'note') return source.author ?? '本地记录';
  return source.author ?? source.ref.split('https://')[0]!.replace(/[（(].*$/, '').trim();
}

export function tripsForCity(trips: readonly StoredTrip[], adminCode: string): StoredTrip[] {
  return trips
    .filter((trip) => trip.pack.city.adminCode === adminCode)
    .sort((a, b) => b.pack.trip.startDate.localeCompare(a.pack.trip.startDate));
}

function normalizeFoodName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function citySpots(trips: readonly StoredTrip[], adminCode: string): SpotCard[] {
  const cards = new Map<string, SpotCard & { tripIds: Set<string> }>();
  for (const trip of [...tripsForCity(trips, adminCode)].reverse()) {
    for (const poi of trip.pack.pois) {
      if (poi.cat !== 'spot') continue;
      const existing = cards.get(poi.id);
      if (existing) {
        existing.tripIds.add(trip.pack.trip.id);
        existing.tripCount = existing.tripIds.size;
        existing.poi = poi;
        existing.tripId = trip.pack.trip.id;
        existing.sourceLabel = sourceLabel(trip.pack, poi.sourceId);
      } else {
        cards.set(poi.id, {
          poi,
          tripId: trip.pack.trip.id,
          tripCount: 1,
          tripIds: new Set([trip.pack.trip.id]),
          sourceLabel: sourceLabel(trip.pack, poi.sourceId),
        });
      }
    }
  }
  return [...cards.values()]
    .sort((a, b) => b.tripCount - a.tripCount)
    .map(({ tripIds: _tripIds, ...card }) => card);
}

export function cityFoods(trips: readonly StoredTrip[], adminCode: string): FoodCard[] {
  const cards = new Map<string, FoodCard & { tripIds: Set<string> }>();
  for (const trip of [...tripsForCity(trips, adminCode)].reverse()) {
    for (const food of trip.pack.foods) {
      const key = food.poiId ? `poi:${food.poiId}` : `name:${normalizeFoodName(food.name)}`;
      const existing = cards.get(key);
      if (existing) {
        existing.tripIds.add(trip.pack.trip.id);
        existing.tripCount = existing.tripIds.size;
        existing.food = food;
        existing.tripId = trip.pack.trip.id;
        existing.sourceLabel = sourceLabel(trip.pack, food.sourceId);
      } else {
        cards.set(key, {
          food,
          tripId: trip.pack.trip.id,
          tripCount: 1,
          tripIds: new Set([trip.pack.trip.id]),
          sourceLabel: sourceLabel(trip.pack, food.sourceId),
        });
      }
    }
  }
  return [...cards.values()]
    .sort((a, b) => b.tripCount - a.tripCount)
    .map(({ tripIds: _tripIds, ...card }) => card);
}
