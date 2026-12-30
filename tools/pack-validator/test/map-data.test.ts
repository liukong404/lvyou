import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateMapManifest } from '@lvyou/core';

const mapDataDir = fileURLToPath(new URL('../../../packages/map-data/', import.meta.url));

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(`${mapDataDir}${name}`, 'utf8')) as T;
}

describe('T25 官方地图底图与清单', () => {
  it('清单通过严格契约校验，并记录真实审图号、来源与未简化声明', () => {
    const manifest = readJson<Record<string, unknown>>('map-manifest.json');
    const result = validateMapManifest(manifest);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.reviewNumber).toBe('GS（2024）0650号');
    expect(result.manifest.sourceUrl).toBe(
      'https://cloudcenter.tianditu.gov.cn/administrativeDivision',
    );
    expect(result.manifest.crs).toContain('CGCS2000');
    expect(result.manifest.simplified).toBe(false);
    expect(result.manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('省级区域与境界线来自同一份官方数据，且包含台湾、港澳、海南', () => {
    const provinces = readJson<{ features: Array<{ properties: { name: string }; geometry: { type: string } }> }>(
      'china-provinces.geojson',
    );
    const lines = readJson<{ features: Array<{ geometry: { type: string } }> }>(
      'china-boundary-lines.geojson',
    );
    expect(provinces.features).toHaveLength(34);
    expect(lines.features).toHaveLength(8);
    const names = new Set(provinces.features.map((feature) => feature.properties.name));
    for (const name of ['台湾省', '香港特别行政区', '澳门特别行政区', '海南省']) {
      expect(names.has(name)).toBe(true);
    }
    expect(
      provinces.features.every((feature) =>
        ['Polygon', 'MultiPolygon'].includes(feature.geometry.type),
      ),
    ).toBe(true);
    expect(
      lines.features.every((feature) =>
        ['LineString', 'MultiLineString'].includes(feature.geometry.type),
      ),
    ).toBe(true);
  });

  it('清单 sha256 与打包的省级 GeoJSON 一致', () => {
    const manifest = readJson<{ sha256: string }>('map-manifest.json');
    const text = readFileSync(`${mapDataDir}china-provinces.geojson`, 'utf8');
    const hash = createHash('sha256').update(text, 'utf8').digest('hex');
    expect(hash).toBe(manifest.sha256);
  });
});
