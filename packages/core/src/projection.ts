/** 行程离线示意图的输入点；lng/lat 均为 GCJ-02。 */
export interface ProjectionPoint {
  lng: number | null;
  lat: number | null;
  geo?: 'gcj02' | 'unknown';
}

export interface ProjectedPoint {
  index: number;
  x: number;
  y: number;
}

export interface ProjectionResult {
  placed: ProjectedPoint[];
  /** 缺少有效坐标、因而不参与绘制的点下标。 */
  unplaced: number[];
  width: number;
  height: number;
}

function isProjectable(point: ProjectionPoint): point is ProjectionPoint & { lng: number; lat: number } {
  return (
    point.geo !== 'unknown' &&
    typeof point.lng === 'number' &&
    typeof point.lat === 'number' &&
    Number.isFinite(point.lng) &&
    Number.isFinite(point.lat)
  );
}

/**
 * 将 GCJ-02 经纬度投影到离线示意画布（Web 墨卡托近似）。
 * 纯函数：不访问网络、不读取地图瓦片；缺失坐标的点进入 unplaced。
 */
export function projectPoints(
  points: readonly ProjectionPoint[],
  width: number,
  height: number,
  padding = 28,
): ProjectionResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError('投影画布宽高必须为正数');
  }
  const safePadding = Math.max(0, Math.min(padding, width / 2, height / 2));
  const placedIndexes: number[] = [];
  const unplaced: number[] = [];
  const projected: Array<{ index: number; lng: number; mercatorY: number }> = [];

  points.forEach((point, index) => {
    if (!isProjectable(point)) {
      unplaced.push(index);
      return;
    }
    const clampedLat = Math.max(-85, Math.min(85, point.lat));
    const rad = (clampedLat * Math.PI) / 180;
    const mercatorX = (point.lng * Math.PI) / 180;
    const mercatorY = Math.log(Math.tan(Math.PI / 4 + rad / 2));
    projected.push({ index, lng: mercatorX, mercatorY });
    placedIndexes.push(index);
  });

  if (projected.length === 0) {
    return { placed: [], unplaced, width, height };
  }

  const innerWidth = Math.max(1, width - safePadding * 2);
  const innerHeight = Math.max(1, height - safePadding * 2);
  const minLng = Math.min(...projected.map((p) => p.lng));
  const maxLng = Math.max(...projected.map((p) => p.lng));
  const minY = Math.min(...projected.map((p) => p.mercatorY));
  const maxY = Math.max(...projected.map((p) => p.mercatorY));
  const spanLng = maxLng - minLng;
  const spanY = maxY - minY;

  // 单点或同一直线时：保持居中，不放大到无意义的尺度。
  const scale = Math.min(
    spanLng > 0 ? innerWidth / spanLng : Number.POSITIVE_INFINITY,
    spanY > 0 ? innerHeight / spanY : Number.POSITIVE_INFINITY,
  );
  const safeScale = Number.isFinite(scale) ? scale : 0;
  const usedWidth = spanLng * safeScale;
  const usedHeight = spanY * safeScale;
  const offsetX = (width - usedWidth) / 2;
  const offsetY = (height - usedHeight) / 2;
  const midLng = (minLng + maxLng) / 2;
  const midY = (minY + maxY) / 2;

  const placed = projected.map((point) => {
    if (safeScale === 0) {
      return { index: point.index, x: width / 2, y: height / 2 };
    }
    return {
      index: point.index,
      x: offsetX + (point.lng - (minLng + maxLng) / 2 + spanLng / 2) * safeScale,
      y: offsetY + (maxY - point.mercatorY) * safeScale,
    };
  });

  // 保留 mid 值用于调试时检查居中意图；无运行时副作用。
  void midLng;
  void midY;

  return { placed, unplaced, width, height };
}
