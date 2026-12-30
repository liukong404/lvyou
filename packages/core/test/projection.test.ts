import { describe, expect, it } from 'vitest';
import { projectPoints } from '../src/projection.js';

describe('projectPoints', () => {
  it('投影到画布边界内并保持点相对方向', () => {
    const result = projectPoints(
      [
        { lng: 106.5773, lat: 29.5572 },
        { lng: 106.579, lat: 29.563 },
        { lng: 106.56, lat: 29.5535 },
      ],
      360,
      420,
    );
    expect(result.unplaced).toEqual([]);
    expect(result.placed).toHaveLength(3);
    const [jiefangbei, hongyadong, shancheng] = result.placed;
    expect(hongyadong!.y).toBeLessThan(jiefangbei!.y);
    expect(shancheng!.x).toBeLessThan(jiefangbei!.x);
    for (const point of result.placed) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(360);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(420);
    }
  });

  it('缺失坐标或 geo=unknown 的点进入 unplaced', () => {
    const result = projectPoints(
      [
        { lng: 106.5, lat: 29.5 },
        { lng: null, lat: null, geo: 'unknown' },
        { lng: null, lat: 29.5 },
      ],
      300,
      300,
    );
    expect(result.placed.map((p) => p.index)).toEqual([0]);
    expect(result.unplaced).toEqual([1, 2]);
  });

  it('单点居中，空输入不报错', () => {
    expect(projectPoints([{ lng: 106.5, lat: 29.5 }], 300, 300).placed[0]).toMatchObject({
      x: 150,
      y: 150,
    });
    expect(projectPoints([], 300, 300)).toMatchObject({ placed: [], unplaced: [] });
  });
});
