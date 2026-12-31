import type { AbortSignalLike } from '../abort';
import { isAbortError, isLocalAgentError, LocalAgentError } from '../errors';
import { parseHttpUrl } from '../url';
import { prepareImageDataUrl } from '../../services/chat-images';

export interface FeedImage {
  index: number;
  dataUrl: string;
}

export interface XhsImageFetcher {
  fetch(url: string, signal?: AbortSignalLike): Promise<string>;
}

/** 总图片上限；实际视觉请求由 feed.ts 按每轮最多 4 张分批，避免单次大包被中止。 */
const MAX_FEED_IMAGES = 12;
const IMAGE_HEADERS: Record<string, string> = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
  accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  referer: 'https://www.xiaohongshu.com/',
};

function allowedImageHost(host: string): boolean {
  const value = host.toLowerCase();
  return (
    value === 'xhscdn.com' ||
    value.endsWith('.xhscdn.com') ||
    value === 'xiaohongshu.com' ||
    value.endsWith('.xiaohongshu.com')
  );
}

/** 只允许下载小红书图片域名；http CDN 地址升级为 https。 */
export function normalizeXhsImageUrl(rawUrl: string): string {
  const url = parseHttpUrl(rawUrl);
  if (!url) {
    throw new LocalAgentError('BAD_REQUEST', '图片地址格式不正确');
  }
  if (url.hasCredentials || !allowedImageHost(url.hostname)) {
    throw new LocalAgentError('BAD_REQUEST', '只允许下载小红书图片域名');
  }
  const port = url.port ? `:${url.port}` : '';
  return `https://${url.hostname}${port}${url.pathname}${url.search}`;
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * App 端先下载到临时文件，再压缩/读取为 data URL 交给视觉模型。
 * H5 的 uni.downloadFile 行为不同，且小红书能力仅 Android App 提供。
 */
export class UniXhsImageFetcher implements XhsImageFetcher {
  fetch(url: string, signal?: AbortSignalLike): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      if (typeof uni === 'undefined' || typeof uni.downloadFile !== 'function') {
        reject(new LocalAgentError('UPSTREAM', '当前环境无法下载小红书图片'));
        return;
      }
      let settled = false;
      let task: UniNamespace.DownloadTask | null = null;
      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort);
      };
      const finish = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onAbort = (): void => {
        try {
          task?.abort();
        } catch {
          // 下载已经结束时 abort 可能抛错，忽略。
        }
        finish(() => reject(abortError()));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        task = uni.downloadFile({
          url,
          header: IMAGE_HEADERS,
          timeout: 20_000,
          success: (response) => {
            if (response.statusCode < 200 || response.statusCode >= 300) {
              finish(() =>
                reject(
                  new LocalAgentError('UPSTREAM', `图片下载返回 HTTP ${response.statusCode}`),
                ),
              );
              return;
            }
            void prepareImageDataUrl(response.tempFilePath).then(
              (image) => finish(() => resolve(image.dataUrl)),
              (error) =>
                finish(() =>
                  reject(
                    isLocalAgentError(error)
                      ? error
                      : new LocalAgentError('UPSTREAM', '图片读取失败'),
                  ),
                ),
            );
          },
          fail: () => {
            finish(() => reject(new LocalAgentError('NETWORK', '图片下载失败或超时')));
          },
        });
        if (signal?.aborted) onAbort();
      } catch {
        finish(() => reject(new LocalAgentError('NETWORK', '图片下载失败或超时')));
      }
    });
  }
}

export async function downloadFeedImages(
  urls: readonly string[],
  fetcher: XhsImageFetcher,
  options: { signal?: AbortSignalLike; limit?: number } = {},
): Promise<{ images: FeedImage[]; warnings: string[] }> {
  const limit = Math.max(1, Math.min(50, options.limit ?? MAX_FEED_IMAGES));
  const images: FeedImage[] = [];
  const warnings: string[] = [];
  for (const [position, rawUrl] of urls.slice(0, limit).entries()) {
    if (options.signal?.aborted) throw abortError();
    try {
      const url = normalizeXhsImageUrl(rawUrl);
      const dataUrl = await fetcher.fetch(url, options.signal);
      if (!dataUrl.startsWith('data:image/')) {
        throw new LocalAgentError('UPSTREAM', '图片内容不是图片');
      }
      images.push({ index: position + 1, dataUrl });
    } catch (error) {
      if (isAbortError(error, options.signal)) throw error;
      warnings.push(`第 ${position + 1} 张图片读取失败`);
    }
  }
  if (urls.length > limit) warnings.push(`仅处理前 ${limit} 张图片`);
  if (images.length === 0 && urls.length > 0) {
    warnings.push('笔记图片均未能读取，本次仅使用正文抽取');
  }
  return { images, warnings };
}
