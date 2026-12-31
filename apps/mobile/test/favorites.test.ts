import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  favoriteRouteIds,
  loadFavoriteRouteIds,
  removeFavoriteRoute,
  toggleFavoriteRoute,
} from '../src/services/favorites';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('路线收藏', () => {
  it('本地持久化、去重并支持取消收藏', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('uni', {
      getStorageSync: (key: string) => store.get(key) ?? '',
      setStorageSync: (key: string, value: string) => store.set(key, value),
      removeStorageSync: (key: string) => store.delete(key),
    });
    loadFavoriteRouteIds(true);
    expect(favoriteRouteIds.value).toEqual([]);
    expect(toggleFavoriteRoute('route-a')).toBe(true);
    expect(toggleFavoriteRoute('route-b')).toBe(true);
    expect(favoriteRouteIds.value).toEqual(['route-b', 'route-a']);

    loadFavoriteRouteIds(true);
    expect(favoriteRouteIds.value).toEqual(['route-b', 'route-a']);
    expect(toggleFavoriteRoute('route-a')).toBe(false);
    expect(favoriteRouteIds.value).toEqual(['route-b']);
    removeFavoriteRoute('route-b');
    expect(favoriteRouteIds.value).toEqual([]);
  });
});
