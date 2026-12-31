export interface AndroidXhsLoginSupport {
  supported: boolean;
  reason: string;
}

interface AndroidCookieManager {
  getCookie(url: string): string | null;
  flush?: () => void;
  flushSync?: () => void;
  removeAllCookies?: (callback: unknown) => void;
  removeSessionCookies?: (callback: unknown) => void;
}

interface AndroidCookieManagerClass {
  getInstance(): AndroidCookieManager;
}

/**
 * 仅 Android App（app-plus）能读取系统 WebView 的 Cookie。
 * 不 root、不读取手机其他数据；只读取 xiaohongshu.com 的登录 Cookie。
 */
export function getAndroidXhsLoginSupport(): AndroidXhsLoginSupport {
  if (typeof plus === 'undefined') {
    return { supported: false, reason: '当前环境不是 Android App，请在 Android 手机上登录小红书。' };
  }
  if (plus.os.name !== 'Android') {
    return { supported: false, reason: '小红书登录目前只在 Android App 内支持。' };
  }
  return { supported: true, reason: '' };
}

/**
 * 从 Android 系统 CookieManager 读取小红书登录态（a1 + web_session）。
 * 只返回给调用方提交给网关，不写本机存储、不打印日志。
 */
export function readAndroidXhsCookie(): string {
  const support = getAndroidXhsLoginSupport();
  if (!support.supported) throw new Error(support.reason);
  let manager: AndroidCookieManager | null = null;
  try {
    const cookieManagerClass = plus.android.importClass(
      'android.webkit.CookieManager',
    ) as unknown as AndroidCookieManagerClass;
    manager = cookieManagerClass.getInstance();
    if (manager && typeof manager.flush === 'function') manager.flush();
    else if (manager && typeof manager.flushSync === 'function') manager.flushSync();
  } catch (error) {
    throw new Error(
      `无法访问 Android WebView 登录态：${error instanceof Error ? error.message : '系统 CookieManager 不可用'}`,
    );
  }
  if (!manager) throw new Error('无法访问 Android WebView 登录态');
  let cookie = '';
  for (const url of [
    'https://www.xiaohongshu.com',
    'https://www.xiaohongshu.com/explore',
    'https://xiaohongshu.com',
  ]) {
    const value = manager.getCookie(url);
    if (typeof value === 'string' && value.trim()) {
      cookie = value.trim();
      break;
    }
  }
  if (!cookie) {
    throw new Error('没有读取到小红书登录态，请先完成小红书网页登录。');
  }
  if (!cookie.includes('a1=') || !cookie.includes('web_session=')) {
    throw new Error('小红书网页登录尚未完成，请确认已登录后再试。');
  }
  return cookie;
}

/**
 * 退出小红书登录时清理本机 WebView Cookie，确保切换账号时不会把旧登录态再次上传。
 * 只清理本 App 的 WebView Cookie 存储，不触碰手机其他应用或系统数据。
 */
export function clearAndroidXhsCookie(): void {
  const support = getAndroidXhsLoginSupport();
  if (!support.supported) return;
  try {
    const cookieManagerClass = plus.android.importClass(
      'android.webkit.CookieManager',
    ) as unknown as AndroidCookieManagerClass;
    const manager = cookieManagerClass.getInstance();
    if (manager && typeof manager.removeAllCookies === 'function') manager.removeAllCookies(null);
    if (manager && typeof manager.flush === 'function') manager.flush();
  } catch (error) {
    console.warn('[lvyou] 清理本机 WebView 登录态失败', error);
  }
}
