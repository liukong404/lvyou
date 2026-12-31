/**
 * App 的 service 层运行在独立 JSCore 中，旧基座没有浏览器全局 URL。
 * 这里只实现图库/小红书需要的 http(s) 绝对地址与相对 Location 解析，不依赖全局 URL。
 */
export interface ParsedHttpUrl {
  protocol: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hasCredentials: boolean;
  origin: string;
  href: string;
}

const ABSOLUTE_RE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(?:#.*)?$/i;

function splitAuthority(authority: string): {
  host: string;
  port: string;
  hasCredentials: boolean;
} | null {
  const at = authority.lastIndexOf('@');
  const hasCredentials = at >= 0;
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
  if (!hostPort) return null;
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']');
    if (end < 0) return null;
    const host = hostPort.slice(0, end + 1);
    const rest = hostPort.slice(end + 1);
    if (!rest) return { host, port: '', hasCredentials };
    if (!rest.startsWith(':')) return null;
    const port = rest.slice(1);
    if (port && !/^\d{1,5}$/.test(port)) return null;
    return { host, port, hasCredentials };
  }
  const colon = hostPort.lastIndexOf(':');
  if (colon >= 0) {
    const host = hostPort.slice(0, colon);
    const port = hostPort.slice(colon + 1);
    if (!host || !/^\d{1,5}$/.test(port)) return null;
    return { host, port, hasCredentials };
  }
  return { host: hostPort, port: '', hasCredentials };
}

export function parseHttpUrl(value: string): ParsedHttpUrl | null {
  const match = ABSOLUTE_RE.exec(value.trim());
  if (!match) return null;
  const protocol = match[1]!.toLowerCase();
  if (protocol !== 'http' && protocol !== 'https') return null;
  const authority = match[2]!;
  const split = splitAuthority(authority);
  if (!split) return null;
  const pathname = match[3] || '/';
  const search = match[4] ?? '';
  const hostname = split.host.toLowerCase();
  const port = split.port ? `:${split.port}` : '';
  return {
    protocol,
    hostname,
    port: split.port,
    pathname,
    search,
    hasCredentials: split.hasCredentials,
    origin: `${protocol}://${hostname}${port}`,
    href: `${protocol}://${split.host}${port}${pathname}${search}`,
  };
}

export function resolveHttpUrl(value: string, base: string): string | null {
  const candidate = value.trim();
  if (ABSOLUTE_RE.test(candidate)) return parseHttpUrl(candidate)?.href ?? null;
  const baseUrl = parseHttpUrl(base);
  if (!baseUrl) return null;
  if (candidate.startsWith('//')) {
    return parseHttpUrl(`${baseUrl.protocol}:${candidate}`)?.href ?? null;
  }
  if (candidate.startsWith('/')) {
    return parseHttpUrl(`${baseUrl.origin}${candidate}`)?.href ?? null;
  }
  if (candidate.startsWith('?')) {
    return parseHttpUrl(`${baseUrl.origin}${baseUrl.pathname}${candidate}`)?.href ?? null;
  }
  const directory = baseUrl.pathname.endsWith('/')
    ? baseUrl.pathname
    : baseUrl.pathname.slice(0, baseUrl.pathname.lastIndexOf('/') + 1);
  return parseHttpUrl(`${baseUrl.origin}${directory}${candidate}`)?.href ?? null;
}
