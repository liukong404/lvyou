import type { AbortSignalLike } from '../abort';
import { LocalAgentError } from '../errors';

export interface XhsHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  signal?: AbortSignalLike;
}

export interface XhsHttpResponse {
  statusCode: number;
  data: unknown;
}

export interface XhsTransport {
  request(request: XhsHttpRequest): Promise<XhsHttpResponse>;
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

/** App 端直连小红书接口；H5 受 CORS 限制，只作为开发环境降级。 */
export class UniXhsTransport implements XhsTransport {
  request(request: XhsHttpRequest): Promise<XhsHttpResponse> {
    return new Promise((resolve, reject) => {
      if (request.signal?.aborted) {
        reject(abortError());
        return;
      }
      let settled = false;
      let task: UniNamespace.RequestTask | null = null;
      const cleanup = (): void => {
        request.signal?.removeEventListener('abort', onAbort);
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
          // 请求已经结束时 abort 可能抛错，忽略。
        }
        finish(() => reject(abortError()));
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        task = uni.request({
          url: request.url,
          method: 'POST',
          header: request.headers,
          data: request.body,
          timeout: request.timeoutMs,
          dataType: 'text',
          success: (response) => {
            finish(() =>
              resolve({ statusCode: response.statusCode, data: response.data }),
            );
          },
          fail: () => {
            if (request.signal?.aborted) {
              finish(() => reject(abortError()));
              return;
            }
            finish(() =>
              reject(
                new LocalAgentError('NETWORK', '小红书请求失败或超时', {
                  retryable: true,
                }),
              ),
            );
          },
        });
        if (request.signal?.aborted) onAbort();
      } catch {
        finish(() =>
          reject(
            new LocalAgentError('NETWORK', '小红书请求失败或超时', {
              retryable: true,
            }),
          ),
        );
      }
    });
  }
}
