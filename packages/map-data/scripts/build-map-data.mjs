#!/usr/bin/env node
/**
 * T25 官方地图底图构建脚本。
 *
 * 来源：国家地理信息公共服务平台（天地图）行政区划可视化
 *       https://cloudcenter.tianditu.gov.cn/administrativeDivision
 *       页面显示：数据更新时间 2026年10月；审图号 GS（2024）0650号；
 *       数据仅供地图可视化使用。
 *
 * 说明：该接口返回 gzip 包裹的 4 字节位打包 JSON；本脚本只做解码和按
 * Polygon/MultiPolygon 与 LineString/MultiLineString 分文件，不改写坐标、
 * 不简化边界、不裁剪港澳台/海南诸岛。运行时零网络请求。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const endpoint = 'https://cloudcenter.tianditu.gov.cn/api/portal/region/map?gb=156000000&level=2';
const sourcePage = 'https://cloudcenter.tianditu.gov.cn/administrativeDivision';

function todayInShanghai() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

function decodeOfficial(payload) {
  let raw = payload;
  if (raw[0] === 0x1f && raw[1] === 0x8b) raw = zlib.gunzipSync(raw);
  const first = raw.toString('utf8', 0, 1);
  if (first === '{') return JSON.parse(raw.toString('utf8'));
  if (raw.length % 4 !== 0) throw new Error(`意外的官方数据长度：${raw.length}`);
  const decoded = Buffer.alloc(raw.length / 4);
  for (let i = 0, j = 0; i + 3 < raw.length; i += 4) {
    decoded[j] = (raw.readUInt32BE(i) >>> 2) & 0xff;
    j += 1;
  }
  return JSON.parse(decoded.toString('utf8'));
}

async function downloadOfficial() {
  const response = await fetch(endpoint, {
    headers: {
      Referer: sourcePage,
      'User-Agent': 'Mozilla/5.0',
      Accept: 'application/json, */*',
    },
  });
  if (!response.ok) throw new Error(`官方数据下载失败：HTTP ${response.status}`);
  const payload = Buffer.from(await response.arrayBuffer());
  return decodeOfficial(payload);
}

const official = await downloadOfficial();
if (official?.type !== 'FeatureCollection' || !Array.isArray(official.features)) {
  throw new Error('官方返回不是 FeatureCollection');
}

const provinces = official.features.filter((feature) =>
  ['Polygon', 'MultiPolygon'].includes(feature?.geometry?.type),
);
const boundaryLines = official.features.filter((feature) =>
  ['LineString', 'MultiLineString'].includes(feature?.geometry?.type),
);

const names = new Set(provinces.map((feature) => feature.properties?.name));
for (const required of ['台湾省', '香港特别行政区', '澳门特别行政区', '海南省']) {
  if (!names.has(required)) throw new Error(`官方数据缺少必要区域：${required}`);
}
if (provinces.length < 34) throw new Error(`省级区域数量异常：${provinces.length}`);
if (boundaryLines.length === 0) throw new Error('官方数据缺少境界线');

const provincesGeojson = { type: 'FeatureCollection', features: provinces };
const boundaryGeojson = { type: 'FeatureCollection', features: boundaryLines };
const provincesText = `${JSON.stringify(provincesGeojson)}\n`;
const boundaryText = `${JSON.stringify(boundaryGeojson)}\n`;
fs.writeFileSync(path.join(root, 'china-provinces.geojson'), provincesText, 'utf8');
fs.writeFileSync(path.join(root, 'china-boundary-lines.geojson'), boundaryText, 'utf8');

const sha256 = crypto.createHash('sha256').update(provincesText, 'utf8').digest('hex');
const manifest = {
  sourceName: '国家地理信息公共服务平台（天地图）· 行政区划可视化',
  sourceUrl: sourcePage,
  reviewNumber: 'GS（2024）0650号',
  sourceVersion: '2026年10月更新（2026-12-31 抓取）',
  license: '官方页面注明：该数据仅供地图可视化使用；对外分发前需另行合规复核。',
  crs: 'CGCS2000（EPSG:4490，约等于 WGS84）',
  simplified: false,
  simplificationBasis: null,
  sha256,
  generatedAt: todayInShanghai(),
};
fs.writeFileSync(path.join(root, 'map-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(`省级区域：${provinces.length}；境界线组：${boundaryLines.length}`);
console.log(`provinces sha256：${sha256}`);
console.log(`已写入 ${root}`);
