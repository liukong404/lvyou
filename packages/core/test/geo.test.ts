import { describe, expect, it } from 'vitest';
import { gcj02ToWgs84 } from '../src/geo.js';

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

/** 测试内独立实现的正算：WGS84 → GCJ-02，用来验证求逆精度。 */
function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

function transformLat(x: number, y: number): number {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return ret;
}

describe('gcj02ToWgs84', () => {
  it('反算结果再正算回 GCJ-02，误差小于 1e-7 度', () => {
    const samples: Array<[number, number]> = [
      [116.404, 39.915],
      [121.4737, 31.2304],
      [113.2644, 23.1291],
      [104.0665, 30.5723],
      [87.6168, 43.8256],
      [126.534, 45.8038],
    ];
    for (const [gcjLng, gcjLat] of samples) {
      const [wgsLng, wgsLat] = gcj02ToWgs84(gcjLng, gcjLat);
      const [backLng, backLat] = wgs84ToGcj02(wgsLng, wgsLat);
      expect(Math.abs(backLng - gcjLng)).toBeLessThan(1e-7);
      expect(Math.abs(backLat - gcjLat)).toBeLessThan(1e-7);
    }
  });

  it('北京天安门附近的 GCJ-02 偏移被正确扣除', () => {
    const [lng, lat] = gcj02ToWgs84(116.404, 39.915);
    expect(lng).toBeCloseTo(116.397756, 5);
    expect(lat).toBeCloseTo(39.913596, 5);
  });

  it('相同输入得到相同结果且不修改参数', () => {
    const first = gcj02ToWgs84(120.1551, 30.2741);
    const second = gcj02ToWgs84(120.1551, 30.2741);
    expect(first).toEqual(second);
  });

  it.each([
    [Number.NaN, 39],
    [116, Number.POSITIVE_INFINITY],
    [0, 51.5],
    [139.7, 35.7],
  ])('拒绝中国范围外或非有限坐标 (%s, %s)', (lng, lat) => {
    expect(() => gcj02ToWgs84(lng, lat)).toThrow(RangeError);
  });
});
