import { hasCityAdminCode, validateTripPack } from '@lvyou/core';
import rawSample from './sample-pack.json';

export const SAMPLE_TRIP_ID = '6f1c2d4e-7a8b-4c9d-8e0f-1a2b3c4d5e6f';

const SAMPLE_IMAGES = new Set([
  'images/xhs-chongqing-night.jpg',
  'images/xhs-chongqing-poster.jpg',
  'images/xhs-chongqing-food-map.jpg',
  'images/xhs-chongqing-search.jpg',
]);

const validation = validateTripPack(rawSample, {
  cityExists: hasCityAdminCode,
  imageExists: (path) => SAMPLE_IMAGES.has(path),
});

if (!validation.ok || !validation.pack) {
  throw new Error(
    `内置重庆示例数据校验失败：${validation.issues.map((issue) => `${issue.code} ${issue.message}`).join('；')}`,
  );
}

export const SAMPLE_PACK = validation.pack;
