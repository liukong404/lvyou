import { GuideError } from './errors.js';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export interface DownloadedImage {
  bytes: Buffer;
  contentType: string;
  extension: 'jpg' | 'png' | 'webp';
}

export interface DownloadImageOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const IMAGE_HEADERS: Record<string, string> = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
  accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
  referer: 'https://www.xiaohongshu.com/',
};

/** 允许小红书图片 CDN；这是防止网关被当作任意 URL 代理的边界。 */
export function isAllowedImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  const allowed =
    host === 'xhscdn.com' ||
    host.endsWith('.xhscdn.com') ||
    host === 'xiaohongshu.com' ||
    host.endsWith('.xiaohongshu.com');
  return allowed;
}

function sniffExtension(bytes: Buffer, contentType: string): { extension: DownloadedImage['extension']; contentType: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: 'jpg', contentType: contentType || 'image/jpeg' };
  }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { extension: 'png', contentType: contentType || 'image/png' };
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { extension: 'webp', contentType: contentType || 'image/webp' };
  }
  return null;
}

/**
 * 下载单张小红书图片。最多 3 次受控重定向、响应体硬上限 10MB；
 * 既检查 Content-Type，也检查真实文件头，拒绝把 HTML 错误页当作图片入库。
 */
export async function downloadImage(rawUrl: string, options: DownloadImageOptions = {}): Promise<DownloadedImage> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new GuideError('BAD_REQUEST', '图片地址格式不正确');
  }
  // 小红书 Web 接口经常返回 http 的 CDN 地址；统一升级为 https 后再校验域名。
  if (current.protocol === 'http:') current.protocol = 'https:';
  if (!isAllowedImageUrl(current)) {
    throw new GuideError('UNSUPPORTED_URL', '只允许下载小红书图片域名（xhscdn.com / xiaohongshu.com）');
  }
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;

  for (let hop = 0; hop < 4; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: IMAGE_HEADERS,
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
    } catch (error) {
      throw new GuideError('NETWORK', '图片下载失败，请稍后重试', { cause: error });
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location) throw new GuideError('UPSTREAM', '图片地址跳转缺少 Location');
      try {
        current = new URL(location, current);
      } catch {
        throw new GuideError('UPSTREAM', '图片跳转地址格式异常');
      }
      if (!isAllowedImageUrl(current)) throw new GuideError('UNSUPPORTED_URL', '图片跳转到了非小红书域名，已停止下载');
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new GuideError('UPSTREAM', `图片下载返回 HTTP ${response.status}`);
    }
    const declaredType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (declaredType && !declaredType.startsWith('image/')) {
      await response.body?.cancel().catch(() => undefined);
      throw new GuideError('PARSE_FAILED', '图片地址返回的不是图片');
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '0');
    if (declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new GuideError('LIMIT', '图片超过 10MB 上限');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new GuideError('PARSE_FAILED', '图片内容为空');
    if (bytes.length > maxBytes) throw new GuideError('LIMIT', '图片超过 10MB 上限');
    const sniffed = sniffExtension(bytes, declaredType);
    if (!sniffed) throw new GuideError('PARSE_FAILED', '图片格式不受支持，仅支持 jpg / png / webp');
    return { bytes, contentType: sniffed.contentType, extension: sniffed.extension };
  }
  throw new GuideError('LIMIT', '图片跳转次数过多');
}
