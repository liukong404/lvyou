import type { MapManifest } from '@lvyou/core';
import provincesRaw from '../../../../packages/map-data/china-provinces.geojson?raw';
import boundaryLinesRaw from '../../../../packages/map-data/china-boundary-lines.geojson?raw';
import mapManifest from '../../../../packages/map-data/map-manifest.json';

export interface ProvinceMapFeature {
  type: 'Feature';
  properties: {
    name: string;
    gb: string;
    lng: number;
    lat: number;
  };
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
}

export interface BoundaryLineFeature {
  type: 'Feature';
  properties: {
    name: string;
    gb: string;
  };
  geometry: {
    type: 'LineString' | 'MultiLineString';
    coordinates: unknown;
  };
}

export interface ProvinceMapCollection {
  type: 'FeatureCollection';
  features: ProvinceMapFeature[];
}

export interface BoundaryLineCollection {
  type: 'FeatureCollection';
  features: BoundaryLineFeature[];
}

export interface ChinaMapBundle {
  provinces: ProvinceMapCollection;
  boundaryLines: BoundaryLineCollection;
  manifest: MapManifest;
}

let cached: ChinaMapBundle | null = null;
const boundsCache = new Map<string, readonly [number, number, number, number]>();

export function loadChinaMapBundle(): ChinaMapBundle {
  if (cached) return cached;
  try {
    const provinces = JSON.parse(provincesRaw) as ProvinceMapCollection;
    const boundaryLines = JSON.parse(boundaryLinesRaw) as BoundaryLineCollection;
    const manifest = mapManifest as MapManifest;
    if (provinces.type !== 'FeatureCollection' || provinces.features.length < 34) {
      throw new Error('省级地图要素不完整');
    }
    if (boundaryLines.type !== 'FeatureCollection' || boundaryLines.features.length === 0) {
      throw new Error('地图境界线缺失');
    }
    cached = { provinces, boundaryLines, manifest };
    return cached;
  } catch (error) {
    throw new Error(`地图数据读取失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function provinceCenter(name: string): [number, number] | null {
  const bundle = loadChinaMapBundle();
  const feature = bundle.provinces.features.find((item) => item.properties.name === name);
  if (!feature) return null;
  return [feature.properties.lng, feature.properties.lat];
}

function visitCoordinates(value: unknown, visit: (lng: number, lat: number) => void): void {
  if (!Array.isArray(value)) return;
  if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    visit(value[0], value[1]);
    return;
  }
  for (const child of value) visitCoordinates(child, visit);
}

export function provinceBounds(name: string): readonly [number, number, number, number] | null {
  const existing = boundsCache.get(name);
  if (existing) return existing;
  const bundle = loadChinaMapBundle();
  const feature = bundle.provinces.features.find((item) => item.properties.name === name);
  if (!feature) return null;
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  visitCoordinates(feature.geometry.coordinates, (lng, lat) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  });
  if (!Number.isFinite(minLng)) return null;
  const bounds = [minLng, minLat, maxLng, maxLat] as const;
  boundsCache.set(name, bounds);
  return bounds;
}

/** 将官方境界线展开为 ECharts lines 系列可直接使用的坐标数组。 */
export function boundaryLineCoords(): Array<Array<[number, number]>> {
  const bundle = loadChinaMapBundle();
  const lines: Array<Array<[number, number]>> = [];
  for (const feature of bundle.boundaryLines.features) {
    const geometry = feature.geometry;
    if (geometry.type === 'LineString') {
      lines.push(geometry.coordinates as Array<[number, number]>);
    } else {
      for (const line of geometry.coordinates as Array<Array<[number, number]>>) {
        lines.push(line);
      }
    }
  }
  return lines;
}

export function mapDataDigest(): { reviewNumber: string; source: string; version: string } {
  const manifest = loadChinaMapBundle().manifest;
  return {
    reviewNumber: manifest.reviewNumber,
    source: manifest.sourceName,
    version: manifest.sourceVersion,
  };
}
