import { describe, expect, it } from 'vitest';
import {
  buildGeoNavigationUrl,
  buildMapWebSearchUrl,
} from '../src/services/navigation';

describe('通用地图导航链接', () => {
  it('Android 使用 geo: 意图，由系统选择已安装地图应用', () => {
    const url = buildGeoNavigationUrl('重庆 解放碑');
    expect(url.startsWith('geo:0,0?q=')).toBe(true);
    expect(url).toBe(`geo:0,0?q=${encodeURIComponent('重庆 解放碑')}`);
    expect(url).not.toContain('amap');
    expect(url).not.toContain('baidu');
  });

  it('H5 兜底地图搜索带城市并使用 HTTPS', () => {
    const url = buildMapWebSearchUrl('解放碑', '重庆');
    expect(url.startsWith('https://uri.amap.com/search?')).toBe(true);
    expect(url).toContain(`keyword=${encodeURIComponent('解放碑')}`);
    expect(url).toContain(`city=${encodeURIComponent('重庆')}`);
    expect(url).toContain('callnative=0');
  });
});
