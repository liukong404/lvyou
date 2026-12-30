import { defineStore } from 'pinia';
import type { FootprintIndex, TripPack, TripStatus } from '@lvyou/core';
import { getCityByAdminCode, hasCityAdminCode, validateTripPack } from '@lvyou/core';
import type { DashboardStats, FoodCard, SpotCard } from '../data/selectors';
import { buildIndex, cityFoods, citySpots, dashboardStats } from '../data/selectors';
import { SAMPLE_PACK, SAMPLE_TRIP_ID } from '../data/sample';
import type { StoredTrip, TravelNote, TravelState } from '../data/types';
import { addDaysIso, todayIso } from '../utils/date';
import { createNoteId, createTripId } from '../utils/id';

const STORAGE_KEY = 'lvyou.state.v1';

function nowIso(): string {
  return new Date().toISOString();
}

function clonePack(pack: TripPack): TripPack {
  return JSON.parse(JSON.stringify(pack)) as TripPack;
}

function emptyState(): TravelState {
  return {
    version: 1,
    initialized: true,
    trips: [],
    currentTripId: null,
    checkins: {},
    guideChecks: {},
    notes: [],
    firstLitAt: {},
    images: {},
  };
}

function seededState(): TravelState {
  const now = nowIso();
  const pack = clonePack(SAMPLE_PACK);
  return {
    ...emptyState(),
    trips: [{ pack, createdAt: now, updatedAt: now }],
    currentTripId: SAMPLE_TRIP_ID,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTravelState(value: unknown): value is TravelState {
  return (
    isRecord(value) &&
    value.version === 1 &&
    value.initialized === true &&
    Array.isArray(value.trips) &&
    Array.isArray(value.notes) &&
    isRecord(value.checkins) &&
    isRecord(value.guideChecks) &&
    isRecord(value.firstLitAt) &&
    isRecord(value.images)
  );
}

function loadState(): TravelState {
  try {
    const raw = uni.getStorageSync(STORAGE_KEY) as unknown;
    const parsed = typeof raw === 'string' && raw.length > 0 ? (JSON.parse(raw) as unknown) : raw;
    if (isTravelState(parsed)) return parsed;
  } catch (error) {
    console.error('[lvyou] 读取本地数据失败，使用示例数据', error);
  }
  return seededState();
}

export interface TripMetaInput {
  title?: string;
  startDate?: string;
  endDate?: string;
}

export interface ImportResult {
  ok: boolean;
  issues: string[];
  tripId?: string;
}

export const useTravelStore = defineStore('travel', {
  state: (): TravelState => loadState(),
  getters: {
    currentTrip(state): StoredTrip | undefined {
      return state.trips.find((trip) => trip.pack.trip.id === state.currentTripId);
    },
    currentPack(): TripPack | null {
      return this.currentTrip?.pack ?? null;
    },
    footprintIndex(state): FootprintIndex {
      return buildIndex(state.trips);
    },
    dashboard(state): DashboardStats {
      return dashboardStats(state.trips, state.checkins);
    },
    imageUrl:
      (state) =>
      (tripId: string, path: string): string => {
        const stored = state.images[`${tripId}:${path}`];
        if (stored) return stored;
        if (tripId === SAMPLE_TRIP_ID) return `/static/packs/chongqing/${path}`;
        if (path.startsWith('/') || path.startsWith('data:')) return path;
        return '';
      },
  },
  actions: {
    persist(): boolean {
      try {
        uni.setStorageSync(STORAGE_KEY, JSON.parse(JSON.stringify(this.$state)) as TravelState);
        return true;
      } catch (error) {
        console.error('[lvyou] 本地保存失败', error);
        uni.showToast({ title: '本地保存失败，请检查存储空间', icon: 'none' });
        return false;
      }
    },

    setCurrentTrip(tripId: string | null): void {
      this.currentTripId = tripId;
      this.persist();
    },

    recomputeLit(cityAdminCode: string): void {
      const stillLit = this.trips.some(
        (trip) =>
          trip.pack.city.adminCode === cityAdminCode && trip.pack.trip.status === 'completed',
      );
      if (!stillLit) {
        delete this.firstLitAt[cityAdminCode];
      } else if (!this.firstLitAt[cityAdminCode]) {
        this.firstLitAt[cityAdminCode] = nowIso();
      }
    },

    setTripStatus(tripId: string, status: TripStatus): boolean {
      const trip = this.trips.find((item) => item.pack.trip.id === tripId);
      if (!trip || trip.pack.trip.status === status) return false;
      trip.pack.trip.status = status;
      trip.pack.revision += 1;
      trip.updatedAt = nowIso();
      this.recomputeLit(trip.pack.city.adminCode);
      return this.persist();
    },

    completeTrip(tripId: string): boolean {
      return this.setTripStatus(tripId, 'completed');
    },

    reopenTrip(tripId: string): boolean {
      return this.setTripStatus(tripId, 'planning');
    },

    deleteTrip(tripId: string): boolean {
      const index = this.trips.findIndex((trip) => trip.pack.trip.id === tripId);
      if (index < 0) return false;
      const cityAdminCode = this.trips[index]!.pack.city.adminCode;
      this.trips.splice(index, 1);
      delete this.checkins[tripId];
      this.notes = this.notes.filter((note) => note.tripId !== tripId);
      for (const key of Object.keys(this.images)) {
        if (key.startsWith(`${tripId}:`)) delete this.images[key];
      }
      for (const key of Object.keys(this.guideChecks)) {
        if (key.startsWith(`${tripId}:`)) delete this.guideChecks[key];
      }
      if (this.currentTripId === tripId) {
        this.currentTripId = this.trips[0]?.pack.trip.id ?? null;
      }
      this.recomputeLit(cityAdminCode);
      return this.persist();
    },

    createTrip(cityAdminCode: string, input: TripMetaInput = {}): string | null {
      const city = getCityByAdminCode(cityAdminCode);
      if (!city) return null;
      const startDate = input.startDate ?? todayIso();
      const endDate = input.endDate ?? addDaysIso(startDate, 2);
      const title = input.title?.trim() || `${city.name}旅行`;
      const pack: TripPack = {
        schemaVersion: 1,
        revision: 1,
        trip: {
          id: createTripId(),
          title,
          startDate,
          endDate,
          status: 'planning',
        },
        city: {
          adminCode: city.adminCode,
          name: city.name,
          province: city.province,
          center: [city.center[0], city.center[1]],
        },
        pois: [],
        days: [],
        foods: [],
        guide: [
          {
            section: '行程说明',
            blocks: [
              {
                type: 'text',
                content: '这条行程由 App 内手动创建，尚未导入攻略内容。可以导入 Trip Pack，或等待后续版本补全编辑。',
              },
            ],
          },
        ],
        sources: [
          {
            id: 's-manual',
            type: 'note',
            ref: 'lvyou App 内手动创建',
            author: 'lvyou',
            capturedAt: todayIso(),
            files: [],
          },
        ],
        meta: {
          generatedBy: 'app',
          generatedAt: todayIso(),
          license: 'self-use',
        },
      };
      const validation = validateTripPack(pack, { cityExists: hasCityAdminCode });
      if (!validation.ok || !validation.pack) return null;
      const now = nowIso();
      this.trips.push({ pack: validation.pack, createdAt: now, updatedAt: now });
      this.currentTripId = pack.trip.id;
      this.persist();
      return pack.trip.id;
    },

    updateTripMeta(tripId: string, input: TripMetaInput): string[] {
      const trip = this.trips.find((item) => item.pack.trip.id === tripId);
      if (!trip) return ['行程不存在'];
      const candidate = clonePack(trip.pack);
      if (input.title !== undefined) candidate.trip.title = input.title.trim();
      if (input.startDate !== undefined) candidate.trip.startDate = input.startDate;
      if (input.endDate !== undefined) candidate.trip.endDate = input.endDate;
      const validation = validateTripPack(candidate, { cityExists: hasCityAdminCode });
      if (!validation.ok || !validation.pack) {
        return validation.issues
          .filter((issue) => issue.severity === 'error')
          .map((issue) => issue.message);
      }
      const normalized = validation.pack;
      if (
        normalizationChanged(trip.pack.trip.title, normalized.trip.title) ||
        trip.pack.trip.startDate !== normalized.trip.startDate ||
        trip.pack.trip.endDate !== normalized.trip.endDate
      ) {
        normalized.revision = trip.pack.revision + 1;
        trip.pack = normalized;
        trip.updatedAt = nowIso();
        this.persist();
      }
      return [];
    },

    toggleCheckin(tripId: string, poiId: string): boolean {
      const trip = this.trips.find((item) => item.pack.trip.id === tripId);
      if (!trip) return false;
      const items = this.checkins[tripId] ?? (this.checkins[tripId] = {});
      if (items[poiId]) delete items[poiId];
      else items[poiId] = nowIso();
      trip.updatedAt = nowIso();
      return this.persist();
    },

    reorderDayItem(tripId: string, dayIndex: number, itemIndex: number, delta: -1 | 1): boolean {
      const trip = this.trips.find((item) => item.pack.trip.id === tripId);
      if (!trip) return false;
      const day = trip.pack.days.find((item) => item.index === dayIndex);
      if (!day) return false;
      const targetIndex = itemIndex + delta;
      if (targetIndex < 0 || targetIndex >= day.items.length) return false;
      const [moving] = day.items.splice(itemIndex, 1);
      if (!moving) return false;
      day.items.splice(targetIndex, 0, moving);
      trip.pack.revision += 1;
      trip.updatedAt = nowIso();
      return this.persist();
    },

    toggleGuideCheck(key: string): boolean {
      this.guideChecks[key] = !this.guideChecks[key];
      return this.persist();
    },

    addNote(tripId: string, content: string): boolean {
      const text = content.trim();
      if (!text) return false;
      const note: TravelNote = {
        id: createNoteId(),
        tripId,
        content: text.slice(0, 2000),
        updatedAt: nowIso(),
      };
      this.notes.push(note);
      return this.persist();
    },

    deleteNote(noteId: string): boolean {
      const next = this.notes.filter((note) => note.id !== noteId);
      if (next.length === this.notes.length) return false;
      this.notes = next;
      return this.persist();
    },

    applyImport(
      input: unknown,
      imageFiles: Record<string, string> = {},
      options: { mode?: 'overwrite' | 'copy' } = {},
    ): ImportResult {
      const validation = validateTripPack(input, {
        cityExists: hasCityAdminCode,
        imageExists: (path) => Object.prototype.hasOwnProperty.call(imageFiles, path),
      });
      if (!validation.ok || !validation.pack) {
        return {
          ok: false,
          issues: validation.issues
            .filter((issue) => issue.severity === 'error')
            .map((issue) => `${issue.code}：${issue.message}`),
        };
      }
      const pack = validation.pack;
      const incomingId = pack.trip.id;
      const existing = this.trips.find((trip) => trip.pack.trip.id === incomingId);
      const useCopy = Boolean(existing) && options.mode === 'copy';
      const tripId = useCopy ? createTripId() : incomingId;
      const now = nowIso();

      if (existing && !useCopy) {
        pack.trip.id = tripId;
        pack.trip.status = existing.pack.trip.status;
        pack.revision = Math.max(existing.pack.revision, pack.revision) + 1;
        existing.pack = pack;
        existing.updatedAt = now;
        for (const key of Object.keys(this.images)) {
          if (key.startsWith(`${tripId}:`)) delete this.images[key];
        }
      } else {
        pack.trip.id = tripId;
        pack.trip.status = 'planning';
        this.trips.push({ pack, createdAt: now, updatedAt: now });
      }

      for (const [path, dataUrl] of Object.entries(imageFiles)) {
        this.images[`${tripId}:${path}`] = dataUrl;
      }
      this.currentTripId = tripId;
      this.recomputeLit(pack.city.adminCode);
      this.persist();
      return { ok: true, issues: validation.issues.map((issue) => issue.message), tripId };
    },

    exportPack(tripId: string): TripPack | null {
      const trip = this.trips.find((item) => item.pack.trip.id === tripId);
      return trip ? clonePack(trip.pack) : null;
    },

    seedDemo(): void {
      const next = seededState();
      this.version = next.version;
      this.initialized = true;
      this.trips = next.trips;
      this.currentTripId = next.currentTripId;
      this.checkins = next.checkins;
      this.guideChecks = next.guideChecks;
      this.notes = next.notes;
      this.firstLitAt = next.firstLitAt;
      this.images = next.images;
      this.persist();
    },

    clearAllData(): void {
      const next = emptyState();
      this.trips = next.trips;
      this.currentTripId = null;
      this.checkins = {};
      this.guideChecks = {};
      this.notes = [];
      this.firstLitAt = {};
      this.images = {};
      this.persist();
    },

    cityTrips(adminCode: string): StoredTrip[] {
      return this.trips.filter((trip) => trip.pack.city.adminCode === adminCode);
    },

    citySpots(adminCode: string): SpotCard[] {
      return citySpots(this.trips, adminCode);
    },

    cityFoods(adminCode: string): FoodCard[] {
      return cityFoods(this.trips, adminCode);
    },
  },
});

function normalizationChanged(before: string, after: string): boolean {
  return before !== after;
}
