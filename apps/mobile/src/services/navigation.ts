/**
 * Android 用标准 geo: 意图，由系统解析到高德/百度/系统地图等已安装应用；
 * 若用户设置了默认地图则直接用默认，否则由系统弹出选择。不硬编码地图厂商。
 * 当前图库没有 POI 坐标，所以 q= 使用“店名/地点 + 城市”的搜索词。
 */
export function buildGeoNavigationUrl(keyword: string): string {
  return `geo:0,0?q=${encodeURIComponent(keyword)}`;
}

/** H5 或没有 geo: 处理器的环境下的网页地图兜底。 */
export function buildMapWebSearchUrl(keyword: string, city?: string | null): string {
  const params = [
    `keyword=${encodeURIComponent(keyword)}`,
    ...(city ? [`city=${encodeURIComponent(city)}`] : []),
    'view=map',
    'src=lvyou',
    'callnative=0',
  ];
  return `https://uri.amap.com/search?${params.join('&')}`;
}

export function openPlaceNavigation(keyword: string, city?: string | null): void {
  const query = keyword.trim();
  if (!query) {
    uni.showToast({ title: '没有可导航的地点', icon: 'none' });
    return;
  }
  if (typeof plus !== 'undefined' && plus.runtime && typeof plus.runtime.openURL === 'function') {
    try {
      plus.runtime.openURL(buildGeoNavigationUrl(query), () => {
        uni.showToast({ title: '没有可用的地图应用', icon: 'none' });
      });
      return;
    } catch {
      uni.showToast({ title: '没有可用的地图应用', icon: 'none' });
      return;
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(buildMapWebSearchUrl(query, city), '_blank', 'noopener,noreferrer');
    return;
  }
  uni.showToast({ title: '当前环境无法打开地图', icon: 'none' });
}
