#!/usr/bin/env node
/**
 * T05 城市字典生成脚本。
 *
 * 输入：AreaCity-JsSpider-StatsGov 2025.251231.260403 版解压后的
 *       ok_data_level3.csv 与 ok_geo.csv。
 * 输出：packages/core/src/city-data.ts
 *
 * 口径：中国内地地级及以上行政区（含 4 个直辖市、地级市、地区、自治州、盟），
 * 排除省直辖县级行政区、港澳台和国外占位行。坐标沿用高德 GCJ-02。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sourceDir = process.argv[2] ?? path.join(root, '.tmp/city-source/extracted');
const outputFile = path.join(root, 'packages/core/src/city-data.ts');
const DATA_FILE = path.join(sourceDir, 'ok_data_level3.csv');
const GEO_FILE = path.join(sourceDir, 'ok_geo.csv');

const SOURCE = {
  sourceName: 'AreaCity-JsSpider-StatsGov',
  sourceVersion: '2025.251231.260403',
  sourceUrl: 'https://github.com/xiangyuecn/AreaCity-JsSpider-StatsGov',
  sourceUpdatedAt: '2026-04-03',
  license: 'MIT',
  coordinateSystem: 'GCJ-02',
  generatedAt: '2026-12-30',
};

// 省直辖县级行政区（县级市/县/林区）不属于本字典的地级及以上口径。
const DIRECT_ADMINISTERED_COUNTY_RE = /^(?:419001|4290\d{2}|4690\d{2}|6590\d{2})$/;
const MAINLAND_PROVINCE_RE = /^(?:1[1-5]|2[1-3]|3[1-7]|4[1-6]|5[0-4]|6[1-5])$/;
const MUNICIPALITIES = new Set(['11', '12', '31', '50']);

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function readCsv(file, requiredColumns, optionalColumns = []) {
  if (!fs.existsSync(file)) {
    throw new Error(`缺少数据文件：${file}\n请先按 tools/city-data/README.md 下载并解压数据。`);
  }
  const lines = fs
    .readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  const header = parseCsvLine(lines[0]).map((name) => name.trim());
  const columns = [...requiredColumns, ...optionalColumns];
  const index = Object.fromEntries(columns.map((column) => [column, header.indexOf(column)]));
  for (const column of requiredColumns) {
    if (index[column] < 0) throw new Error(`${file} 缺少列：${column}`);
  }
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    return Object.fromEntries(columns.map((column) => [column, cells[index[column]] ?? '']));
  });
}

const dataRows = readCsv(DATA_FILE, ['id', 'pid', 'deep', 'name', 'ext_id', 'ext_name']);
const geoRows = readCsv(GEO_FILE, ['id', 'pid', 'deep', 'geo']);
const geoById = new Map(geoRows.map((row) => [row.id, row]));
const provinceByExtId = new Map(
  dataRows
    .filter((row) => row.deep === '0')
    .map((row) => [row.ext_id.slice(0, 2), row.ext_name]),
);

const cities = [];
const rejected = [];
for (const row of dataRows) {
  const isProvinceRow = row.deep === '0';
  const isPrefectureRow = row.deep === '1';
  if (!isProvinceRow && !isPrefectureRow) continue;
  const adminCode = row.ext_id.slice(0, 6);
  if (adminCode.length !== 6 || adminCode === '000000') {
    rejected.push(`${row.ext_id} ${row.ext_name}（无有效 adminCode）`);
    continue;
  }
  const provinceCode = adminCode.slice(0, 2);
  if (!MAINLAND_PROVINCE_RE.test(provinceCode)) {
    rejected.push(`${adminCode} ${row.ext_name}（非内地地级及以上口径）`);
    continue;
  }
  // 四个直辖市以省级行本身作为 City（110000/120000/310000/500000），
  // 不使用来源中“市辖区/城区/郊县”的虚拟地级行。
  if (MUNICIPALITIES.has(provinceCode)) {
    if (!isProvinceRow) {
      rejected.push(`${adminCode} ${row.ext_name}（直辖市虚拟下级行，由省级行代替）`);
      continue;
    }
  } else if (!isPrefectureRow) {
    continue;
  }
  if (DIRECT_ADMINISTERED_COUNTY_RE.test(adminCode)) {
    rejected.push(`${adminCode} ${row.ext_name}（省直辖县级行政区）`);
    continue;
  }
  const geo = geoById.get(row.id)?.geo?.trim() ?? '';
  if (!geo || geo === 'EMPTY') {
    throw new Error(`城市缺少中心坐标：${adminCode} ${row.ext_name}`);
  }
  const [lng, lat] = geo.split(/\s+/).map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(`城市坐标无效：${adminCode} ${row.ext_name} = ${geo}`);
  }
  const province = isProvinceRow ? row.ext_name : provinceByExtId.get(provinceCode);
  if (!province) throw new Error(`缺少省级名称：${provinceCode}`);
  cities.push({
    adminCode,
    name: row.name,
    fullName: row.ext_name,
    province,
    center: [Number(lng.toFixed(6)), Number(lat.toFixed(6))],
  });
}

const seen = new Set();
for (const city of cities) {
  if (seen.has(city.adminCode)) throw new Error(`城市代码重复：${city.adminCode}`);
  seen.add(city.adminCode);
}
cities.sort((a, b) => a.adminCode.localeCompare(b.adminCode));

const expectedMinimum = 330;
if (cities.length < expectedMinimum) {
  throw new Error(`城市数量异常：${cities.length}（至少应 ${expectedMinimum}）`);
}

const meta = { ...SOURCE, cityCount: cities.length };
const lines = [
  '// 本文件由 tools/city-data/build-city-registry.mjs 生成，请勿手工编辑。',
  "import type { CityDictionaryEntry } from './city-types.js';",
  '',
  `export const CITY_DICTIONARY_META = ${JSON.stringify(meta, null, 2)} as const;`,
  '',
  'export const CITY_DICTIONARY: readonly CityDictionaryEntry[] = [',
  ...cities.map(
    (city) =>
      `  { adminCode: ${JSON.stringify(city.adminCode)}, name: ${JSON.stringify(city.name)}, fullName: ${JSON.stringify(city.fullName)}, province: ${JSON.stringify(city.province)}, center: [${city.center[0]}, ${city.center[1]}] },`,
  ),
  '];',
  '',
];
fs.writeFileSync(outputFile, lines.join('\n'), 'utf8');
console.log(`已生成 ${outputFile}`);
console.log(`收录 ${cities.length} 个内地地级及以上行政区，排除 ${rejected.length} 行。`);
console.log('排除项：');
for (const item of rejected) console.log(`  - ${item}`);
