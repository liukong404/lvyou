import { CHINA_LAT_RANGE, CHINA_LNG_RANGE } from './schema.js';

/**
 * GCJ-02 → WGS84（用于中国足迹地图的城市中心）。
 *
 * Trip Pack / City 的中心坐标契约为 GCJ-02，而合规省级底图通常使用
 * CGCS2000（近似 WGS84）。这里用正算偏移迭代求逆，20 次以内收敛；
 * 不要用它处理行程地图（行程地图仍全部使用 GCJ-02）。
 *
 * 仅接受中国范围内的坐标，避免把境外坐标静默套用中国偏移。
 */
export function gcj02ToWgs84(gcjLng: number, gcjLat: number): [number, number] {
  if (
    !Number.isFinite(gcjLng) ||
    !Number.isFinite(gcjLat) ||
    gcjLng < CHINA_LNG_RANGE[0] ||
    gcjLng > CHINA_LNG_RANGE[1] ||
    gcjLat < CHINA_LAT_RANGE[0] ||
    gcjLat > CHINA_LAT_RANGE[1]
  ) {
    throw new RangeError('gcj02ToWgs84 仅接受中国范围内有限的 GCJ-02 经纬度');
  }

  let wgsLng = gcjLng;
  let wgsLat = gcjLat;

  for (let i = 0; i < 20; i += 1) {
    const offset = gcjOffset(wgsLng, wgsLat);
    const nextLng = gcjLng - offset[0];
    const nextLat = gcjLat - offset[1];
    const delta = Math.max(Math.abs(nextLng - wgsLng), Math.abs(nextLat - wgsLat));
    wgsLng = nextLng;
    wgsLat = nextLat;
    if (delta < 1e-12) break;
  }

  return [wgsLng, wgsLat];
}

const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;
const PI = Math.PI;

/** WGS84 点在 GCJ-02 下的坐标偏移（度）。 */
function gcjOffset(lng: number, lat: number): [number, number] {
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - GCJ_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * PI);
  return [dLng, dLat];
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}
