import { describe, expect, it } from 'vitest';
import {
  cities,
  displaySourceTitle,
  foodsForCity,
  popularRoutes,
  sortCityFoods,
  sortRoutes,
} from '../src/services/graph-search.js';

describe('displaySourceTitle', () => {
  it('去掉标题里的 emoji 与变体选择符，保留中文和数字', () => {
    expect(displaySourceTitle('🏃这个假期，必须要去一趟重庆！')).toBe('这个假期，必须要去一趟重庆！');
    expect(displaySourceTitle('重庆两天行程｜夜景地道小吃全打卡')).toBe('重庆两天行程｜夜景地道小吃全打卡');
    expect(displaySourceTitle('Day 2：鹅岭二厂 ➊')).toBe('Day 2：鹅岭二厂');
  });

  it('只含空白或空值的标题返回空串', () => {
    expect(displaySourceTitle(null)).toBe('');
    expect(displaySourceTitle(undefined)).toBe('');
    expect(displaySourceTitle('   \n\t ')).toBe('');
  });

  it('保留非 emoji 的增补平面字符（如生僻字）', () => {
    expect(displaySourceTitle('𠀀山')).toBe('𠀀山');
  });
});

const hasGraph = cities().length > 0;

describe.skipIf(!hasGraph)('原文链接', () => {
  it('App 快照中的路线与美食来源带小红书原文 URL', () => {
    const city = cities()[0]!.name;
    const route = popularRoutes(city).find((item) => Boolean(item.articleUrl));
    expect(route?.articleUrl).toMatch(
      /^https:\/\/(?:[a-z0-9-]+\.)?xiaohongshu\.com\//,
    );
    const food = foodsForCity(city).find((item) => Boolean(item.articleUrl));
    expect(food?.articleUrl).toMatch(
      /^https:\/\/(?:[a-z0-9-]+\.)?xiaohongshu\.com\//,
    );
  });
});

describe.skipIf(!hasGraph)('foodsForCity', () => {
  it('按城市聚合美食并去重，按推荐优先级排序', () => {
    const city = cities()[0]!.name;
    const foods = foodsForCity(city);
    expect(foods.length).toBeGreaterThan(0);
    const ids = foods.map((item) => item.food.id);
    expect(new Set(ids).size).toBe(ids.length);
    const priorities = foods.map((item) => item.food.priority ?? 9);
    expect([...priorities].sort((a, b) => a - b)).toEqual(priorities);
    expect(foods.some((item) => Boolean(item.food.recNote))).toBe(true);
    expect(foods.every((item) => item.mentions >= 1)).toBe(true);
    expect(foods.some((item) => item.mentions > 1)).toBe(true);
  });

  it('按关键词过滤美食，并保留来源路线', () => {
    const city = cities()[0]!.name;
    const foods = foodsForCity(city);
    const sample = foods[0]!;
    expect(sample.routeId).toBeTruthy();
    expect(sample.routeName).toBeTruthy();
    const matched = foodsForCity(city, sample.food.name);
    expect(matched.length).toBeGreaterThan(0);
    expect(matched.some((item) => item.food.id === sample.food.id)).toBe(true);
    expect(
      matched.every((item) =>
        [
          item.food.name,
          item.food.branch ?? '',
          ...item.food.kinds,
          ...item.food.areas,
          item.food.recNote ?? '',
          item.articleTitle ?? '',
        ]
          .join(' ')
          .includes(sample.food.name),
      ),
    ).toBe(true);
  });

  it('按热度与最新来源时间排序，并保留入库时间', () => {
    const city = cities()[0]!.name;
    const sample = foodsForCity(city)[0]!;
    const older = {
      ...sample,
      food: { ...sample.food, id: 'food:older', name: '旧店' },
      mentions: 5,
      latestAt: '2026-01-01T00:00:00.000Z',
    };
    const newer = {
      ...sample,
      food: { ...sample.food, id: 'food:newer', name: '新店' },
      mentions: 1,
      latestAt: '2027-01-01T00:00:00.000Z',
    };
    expect(sortCityFoods([older, newer], 'heat')[0]!.food.name).toBe('旧店');
    expect(sortCityFoods([older, newer], 'latest')[0]!.food.name).toBe('新店');

    const hot = foodsForCity(city, '', 'heat');
    const mentions = hot.map((item) => item.mentions);
    expect([...mentions].sort((a, b) => b - a)).toEqual(mentions);
    const latest = foodsForCity(city, '', 'latest');
    expect(latest.every((item) => item.latestAt)).toBe(true);
    const times = latest.map((item) => item.latestAt);
    expect([...times].sort().reverse()).toEqual(times);
  });
});

describe.skipIf(!hasGraph)('sortRoutes', () => {
  it('按入库时间倒序排列路线，旧数据使用回退时间', () => {
    const city = cities()[0]!.name;
    const sample = popularRoutes(city)[0]!;
    const older = { ...sample, id: 'older', addedAt: '2026-01-01T00:00:00.000Z' };
    const newer = { ...sample, id: 'newer', addedAt: '2027-01-01T00:00:00.000Z' };
    expect(sortRoutes([older, newer], 'latest').map((route) => route.id)).toEqual([
      'newer',
      'older',
    ]);

    const noTime = { ...sample, id: 'no-time', addedAt: '' };
    expect(
      sortRoutes([noTime, older], 'latest', '2026-06-01T00:00:00.000Z').map((route) => route.id),
    ).toEqual(['no-time', 'older']);
  });
});
