import { CITY_DICTIONARY, CITY_DICTIONARY_META } from './city-data.js';
import type { CityDictionaryEntry } from './city-types.js';

export type { CityDictionaryEntry, CityDictionaryMeta } from './city-types.js';
export { CITY_DICTIONARY, CITY_DICTIONARY_META };

const byAdminCode = new Map(CITY_DICTIONARY.map((city) => [city.adminCode, city]));

function normalize(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
}

/** 城市代码是否在 T05 内地地级及以上城市字典中。供校验器 `cityExists` 注入。 */
export function hasCityAdminCode(adminCode: string): boolean {
  return byAdminCode.has(adminCode);
}

export function getCityByAdminCode(adminCode: string): CityDictionaryEntry | undefined {
  return byAdminCode.get(adminCode);
}

export function listCities(): readonly CityDictionaryEntry[] {
  return CITY_DICTIONARY;
}

/** 本地搜索：匹配代码、短名、正式名称、省份；空查询返回全部。 */
export function searchCities(query: string): readonly CityDictionaryEntry[] {
  const keyword = normalize(query);
  if (keyword.length === 0) return CITY_DICTIONARY;
  return CITY_DICTIONARY.filter((city) =>
    [city.adminCode, city.name, city.fullName, city.province].some((value) =>
      normalize(value).includes(keyword),
    ),
  );
}

export function listProvinces(): readonly string[] {
  return [...new Set(CITY_DICTIONARY.map((city) => city.province))];
}

export function listCitiesByProvince(province: string): readonly CityDictionaryEntry[] {
  return CITY_DICTIONARY.filter((city) => city.province === province);
}
