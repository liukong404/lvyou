export interface AndroidXhsLoginSupport {
  supported: boolean;
  reason: string;
}

interface AndroidCookieManager {
  getCookie(url: string): string | null;
  flush?: () => void;
  flushSync?: () => void;
}

interface AndroidCookieManagerClass {
  getInstance(): AndroidCookieManager;
}

/**
 * 仅 Android App（app-plus）能读取系统 WebView 的 Cookie。
 * H5 读不到跨站 Cookie，继续走“由网关持有登录态”的方式。
 */
export function getAndroidXhsLoginSupport(): AndroidXhsLoginSupport {
  if (typeof plus === 'undefined') {
    return { supported: false, reason: '当前环境不是 Android App，请使用下方登录态方式连接攻略服务。' };
  }
  if (plus.os.name !== 'Android') {
    return { supported: false, reason: '小红书网页登录目前只在 Android App 内支持。' };
  }
  return { supported: true, reason: '' };
}

/**
 * 从 Android 系统 CookieManager 读取小红书登录态（a1 + web_session）。
 * 只返回给调用方提交给个人网关，不写本机存储、不打印日志。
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
    'https://www.xiaohongshu.com/login',
    'https://xiaohongshu.com',
  ]) {
    const value = manager.getCookie(url);
    if (typeof value === 'string' && value.trim()) {
      cookie = value.trim();
      break;
    }
  }
  if (!cookie) {
    throw new Error('没有读取到小红书登录态，请先打开登录页完成登录，返回后再读取。');
  }
  if (!cookie.includes('a1=') || !cookie.includes('web_session=')) {
    throw new Error('已读到 WebView Cookie，但缺少 a1 或 web_session，请确认小红书网页登录已经完成。');
  }
  return cookie;
}
