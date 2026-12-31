import { ref } from 'vue';

const STORAGE_KEY = 'lvyou.favorites.routes.v1';
const MAX_FAVORITES = 200;

/** 供页面响应式共享的路线收藏 ID 列表。 */
export const favoriteRouteIds = ref<string[]>([]);
let loaded = false;

function readStored(): string[] {
  if (typeof uni === 'undefined') return [];
  try {
    const raw = uni.getStorageSync(STORAGE_KEY) as unknown;
    const parsed: unknown =
      typeof raw === 'string' && raw ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const ids: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!id || ids.includes(id)) continue;
      ids.push(id);
      if (ids.length >= MAX_FAVORITES) break;
    }
    return ids;
  } catch {
    return [];
  }
}

function persist(next: string[]): void {
  if (typeof uni === 'undefined') {
    throw new Error('当前环境不支持本地收藏');
  }
  try {
    uni.setStorageSync(STORAGE_KEY, JSON.stringify(next));
  } catch {
    throw new Error('收藏保存失败，请检查本地存储空间');
  }
  favoriteRouteIds.value = next;
}

export function loadFavoriteRouteIds(force = false): void {
  if (loaded && !force) return;
  favoriteRouteIds.value = readStored();
  loaded = true;
}

export function isFavoriteRoute(routeId: string): boolean {
  loadFavoriteRouteIds();
  return favoriteRouteIds.value.includes(routeId);
}

export function toggleFavoriteRoute(routeId: string): boolean {
  loadFavoriteRouteIds();
  const id = routeId.trim();
  if (!id) throw new Error('路线不存在');
  if (favoriteRouteIds.value.includes(id)) {
    persist(favoriteRouteIds.value.filter((item) => item !== id));
    return false;
  }
  if (favoriteRouteIds.value.length >= MAX_FAVORITES) {
    throw new Error('收藏夹已满，请先移除一些路线');
  }
  persist([id, ...favoriteRouteIds.value]);
  return true;
}

export function removeFavoriteRoute(routeId: string): void {
  loadFavoriteRouteIds();
  const id = routeId.trim();
  if (!id || !favoriteRouteIds.value.includes(id)) return;
  persist(favoriteRouteIds.value.filter((item) => item !== id));
}
