import type { TripPack } from '@lvyou/core';

export interface StoredTrip {
  pack: TripPack;
  createdAt: string;
  updatedAt: string;
}

export interface TravelNote {
  id: string;
  tripId: string;
  content: string;
  updatedAt: string;
}

export interface TravelState {
  version: 1;
  initialized: boolean;
  trips: StoredTrip[];
  currentTripId: string | null;
  /** tripId -> poiId -> 打卡时间 ISO */
  checkins: Record<string, Record<string, string>>;
  /** tripId:section:block:item -> 是否勾选 */
  guideChecks: Record<string, boolean>;
  notes: TravelNote[];
  /** 城市 adminCode -> 首次点亮时间 ISO */
  firstLitAt: Record<string, string>;
  /** `${tripId}:images/a.jpg` -> data URL */
  images: Record<string, string>;
}
