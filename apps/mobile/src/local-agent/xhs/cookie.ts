import { LocalAgentError } from '../errors';

export function parseCookiePairs(cookie: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const part of cookie.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    pairs.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return pairs;
}

export function cookieHasSession(cookie: string | null | undefined): boolean {
  if (!cookie) return false;
  const pairs = parseCookiePairs(cookie);
  return Boolean(pairs.get('a1') && pairs.get('web_session'));
}

export function requireXhsCookie(cookie: string | null): string {
  if (!cookie || !cookieHasSession(cookie)) {
    throw new LocalAgentError(
      'LOGIN_REQUIRED',
      '需要先登录小红书。请在「我的」中登录后再搜索或读取笔记。',
    );
  }
  return cookie;
}

/** 只用于内存缓存的区分，不用于安全校验，也不写日志。 */
export function cookieFingerprint(cookie: string): string {
  let hash = 2166136261;
  for (let index = 0; index < cookie.length; index += 1) {
    hash ^= cookie.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(16)}-${cookie.length}`;
}
