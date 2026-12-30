import { createHash } from 'node:crypto';
import { GuideError } from './errors.js';

const MAX_COOKIE_LENGTH = 24_000;

function pairLine(name: unknown, value: unknown): string | null {
  if (typeof name !== 'string' || typeof value !== 'string') return null;
  const cleanName = name.trim();
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(cleanName)) return null;
  const cleanValue = value.replace(/[\r\n]/g, '').trim();
  if (cleanValue.length > 8000) return null;
  return `${cleanName}=${cleanValue}`;
}

/** 接受浏览器请求头字符串、JSON 数组或单条 JSON 对象；绝不回显 Cookie 值。 */
export function normalizeCookie(input: string): string {
  let text = input.trim();
  if (!text) throw new GuideError('BAD_REQUEST', 'Cookie 不能为空');
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  if (text.includes('\r') || text.includes('\n')) {
    throw new GuideError('BAD_REQUEST', 'Cookie 必须是单行文本，不能包含换行');
  }

  const fromJson = parseJsonCookie(text);
  if (fromJson !== null) text = fromJson;
  if (text.length > MAX_COOKIE_LENGTH) {
    throw new GuideError('LIMIT', 'Cookie 过长，无法保存');
  }

  const pairs = text
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const index = part.indexOf('=');
      if (index <= 0) return null;
      return pairLine(part.slice(0, index), part.slice(index + 1));
    })
    .filter((part): part is string => part !== null);

  const unique = new Map<string, string>();
  for (const pair of pairs) {
    const index = pair.indexOf('=');
    unique.set(pair.slice(0, index), pair);
  }
  if (unique.size === 0) throw new GuideError('BAD_REQUEST', 'Cookie 格式无法识别');
  return [...unique.values()].join('; ');
}

function parseJsonCookie(text: string): string | null {
  if (!(text.startsWith('[') || text.startsWith('{'))) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const pairs = items
      .map((item) => {
        if (typeof item !== 'object' || item === null) return null;
        const record = item as Record<string, unknown>;
        return pairLine(record.name, record.value);
      })
      .filter((item): item is string => item !== null);
    return pairs.length > 0 ? pairs.join('; ') : null;
  } catch {
    return null;
  }
}

export function parseCookiePairs(cookie: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const part of cookie.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    pairs.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return pairs;
}

export function cookieHasSession(cookie: string): boolean {
  const pairs = parseCookiePairs(cookie);
  return Boolean(pairs.get('a1') && pairs.get('web_session'));
}

export function requireSearchCookie(cookie: string | null): string {
  if (!cookie) {
    throw new GuideError('UNAUTHENTICATED', '尚未配置小红书登录态。搜索和排序需要登录；请粘贴链接或在网关设置 Cookie。');
  }
  const pairs = parseCookiePairs(cookie);
  if (!pairs.get('a1') || !pairs.get('web_session')) {
    throw new GuideError('UNAUTHENTICATED', '小红书登录态不完整：需要同时包含 a1 与 web_session。');
  }
  return cookie;
}

/** 用于日志关联，不可逆，不包含 Cookie 原文。 */
export function cookieFingerprint(cookie: string): string {
  return createHash('sha256').update(cookie).digest('hex').slice(0, 8);
}
