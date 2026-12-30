import { describe, expect, it } from 'vitest';
import {
  cookieFingerprint,
  cookieHasSession,
  normalizeCookie,
  parseCookiePairs,
  requireSearchCookie,
} from '../src/cookie.js';
import { GuideError } from '../src/errors.js';
import { catchGuideError } from './helpers.js';

describe('normalizeCookie', () => {
  it('接受浏览器请求头字符串并规范化空白', () => {
    expect(normalizeCookie('  a1=abc;  web_session=xyz ; foo=bar  ')).toBe('a1=abc; web_session=xyz; foo=bar');
  });

  it('接受 JSON 数组（按 name/value 解析，忽略无关字段）', () => {
    const input = JSON.stringify([
      { name: 'a1', value: 'abc', domain: '.xiaohongshu.com', httpOnly: true },
      { name: 'web_session', value: 'xyz' },
      { name: 'bad name', value: 'ignored' },
      { value: 'missing-name' },
    ]);
    expect(normalizeCookie(input)).toBe('a1=abc; web_session=xyz');
  });

  it('接受单个 JSON 对象', () => {
    expect(normalizeCookie(JSON.stringify({ name: 'a1', value: 'abc' }))).toBe('a1=abc');
  });

  it('同名 Cookie 去重并保留最后一次的值', () => {
    expect(normalizeCookie('a1=old; web_session=xyz; a1=new')).toBe('a1=new; web_session=xyz');
  });

  it('保留值中的等号，去掉值首尾空白', () => {
    expect(normalizeCookie('a1= abc== ; web_session=xyz')).toBe('a1=abc==; web_session=xyz');
  });

  it('去掉外层引号', () => {
    expect(normalizeCookie('"a1=abc; web_session=xyz"')).toBe('a1=abc; web_session=xyz');
  });

  it('拒绝空字符串与只有空白的输入', () => {
    expect(catchGuideError(() => normalizeCookie('')).code).toBe('BAD_REQUEST');
    expect(catchGuideError(() => normalizeCookie('   ')).code).toBe('BAD_REQUEST');
  });

  it('拒绝无法识别的 Cookie 格式', () => {
    expect(catchGuideError(() => normalizeCookie('not-a-cookie; foo')).code).toBe('BAD_REQUEST');
  });

  it('拒绝包含换行的 Cookie，而不是静默拼接', () => {
    expect(catchGuideError(() => normalizeCookie('a1=abc\nweb_session=xyz')).code).toBe('BAD_REQUEST');
    expect(catchGuideError(() => normalizeCookie('a1=abc\rweb_session=xyz')).code).toBe('BAD_REQUEST');
  });

  it('拒绝超过长度上限的 Cookie', () => {
    expect(catchGuideError(() => normalizeCookie(`a1=${'x'.repeat(24_001)}`)).code).toBe('LIMIT');
  });
});

describe('requireSearchCookie', () => {
  it('缺少 Cookie 时抛出 UNAUTHENTICATED', () => {
    const error = catchGuideError(() => requireSearchCookie(null));
    expect(error).toBeInstanceOf(GuideError);
    expect(error.code).toBe('UNAUTHENTICATED');
  });

  it('缺少 a1 或 web_session 时抛出 UNAUTHENTICATED', () => {
    expect(catchGuideError(() => requireSearchCookie('web_session=xyz')).code).toBe('UNAUTHENTICATED');
    expect(catchGuideError(() => requireSearchCookie('a1=abc')).code).toBe('UNAUTHENTICATED');
    expect(catchGuideError(() => requireSearchCookie('a1=; web_session=xyz')).code).toBe('UNAUTHENTICATED');
    expect(catchGuideError(() => requireSearchCookie('a1=abc; web_session=')).code).toBe('UNAUTHENTICATED');
  });

  it('a1 与 web_session 齐全时返回原 Cookie', () => {
    const cookie = 'a1=abc; web_session=xyz';
    expect(requireSearchCookie(cookie)).toBe(cookie);
  });
});

describe('Cookie 辅助函数', () => {
  it('parseCookiePairs 跳过无效片段并裁剪空白', () => {
    const pairs = parseCookiePairs('a1=abc; web_session=xyz; broken; empty=');
    expect(pairs.get('a1')).toBe('abc');
    expect(pairs.get('web_session')).toBe('xyz');
    expect(pairs.has('broken')).toBe(false);
    expect(pairs.get('empty')).toBe('');
  });

  it('cookieHasSession 同时检查 a1 与 web_session', () => {
    expect(cookieHasSession('a1=abc; web_session=xyz')).toBe(true);
    expect(cookieHasSession('a1=abc')).toBe(false);
    expect(cookieHasSession('web_session=xyz')).toBe(false);
  });

  it('fingerprint 稳定、定长且不回显 Cookie 内容', () => {
    const first = cookieFingerprint('a1=secret-value; web_session=other-secret');
    const second = cookieFingerprint('a1=secret-value; web_session=other-secret');
    expect(first).toBe(second);
    expect(first).toHaveLength(8);
    expect(first).not.toContain('secret');
  });
});
