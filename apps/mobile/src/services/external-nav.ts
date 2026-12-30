/** 外部导航深链：只负责把用户带到高德，不在应用内请求在线地图。 */
export function openExternalNavigation(lng: number, lat: number, name: string): void {
  const url = `https://uri.amap.com/marker?position=${lng},${lat}&name=${encodeURIComponent(name)}&coordinate=gaode&callnative=1`;
  const plusRuntime = (globalThis as unknown as { plus?: { runtime?: { openURL?: (url: string) => void } } }).plus?.runtime;
  if (plusRuntime?.openURL) {
    plusRuntime.openURL(url);
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  uni.showToast({ title: '当前环境无法打开外部导航', icon: 'none' });
}
