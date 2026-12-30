import { describe, expect, it } from 'vitest';
import {
  CITY_DICTIONARY,
  CITY_DICTIONARY_META,
  getCityByAdminCode,
  hasCityAdminCode,
  listCitiesByProvince,
  listProvinces,
  searchCities,
} from '../src/city-registry.js';
import { CHINA_LAT_RANGE, CHINA_LNG_RANGE } from '../src/schema.js';

describe('T05 城市字典', () => {
  it('收录 337 个内地地级及以上行政区，含四个直辖市', () => {
    expect(CITY_DICTIONARY_META.cityCount).toBe(337);
    expect(CITY_DICTIONARY).toHaveLength(337);
    for (const code of ['110000', '120000', '310000', '500000']) {
      expect(getCityByAdminCode(code)).toBeDefined();
    }
    expect(getCityByAdminCode('500000')).toMatchObject({
      name: '重庆',
      fullName: '重庆市',
      province: '重庆市',
    });
  });

  it('不使用直辖市虚拟下级行，也不收省直辖县级行政区', () => {
    for (const code of ['110100', '500100', '500200', '419001', '429004', '469001', '659001']) {
      expect(hasCityAdminCode(code)).toBe(false);
    }
  });

  it('城市代码唯一且中心点均在中国坐标范围（GCJ-02）', () => {
    const codes = new Set<string>();
    for (const city of CITY_DICTIONARY) {
      expect(city.adminCode).toMatch(/^\d{6}$/);
      expect(codes.has(city.adminCode)).toBe(false);
      codes.add(city.adminCode);
      expect(city.center[0]).toBeGreaterThanOrEqual(CHINA_LNG_RANGE[0]);
      expect(city.center[0]).toBeLessThanOrEqual(CHINA_LNG_RANGE[1]);
      expect(city.center[1]).toBeGreaterThanOrEqual(CHINA_LAT_RANGE[0]);
      expect(city.center[1]).toBeLessThanOrEqual(CHINA_LAT_RANGE[1]);
    }
  });

  it('支持按代码、城市名、省份与全角空格搜索，省份列表可分组', () => {
    expect(searchCities('500000').map((city) => city.name)).toEqual(['重庆']);
    expect(searchCities(' 重 庆 ').map((city) => city.name)).toEqual(['重庆']);
    expect(searchCities('广东省').every((city) => city.province === '广东省')).toBe(true);
    expect(searchCities('').length).toBe(CITY_DICTIONARY.length);
    expect(listProvinces()).toContain('重庆市');
    expect(listCitiesByProvince('重庆市').map((city) => city.adminCode)).toEqual(['500000']);
  });

  it('未收录代码不会被 hasCityAdminCode 误判为合法', () => {
    expect(hasCityAdminCode('999999')).toBe(false);
    expect(hasCityAdminCode('50000')).toBe(false);
    expect(hasCityAdminCode('5000000')).toBe(false);
  });
});
