import { describe, expect, it } from 'vitest';
import { downloadImage, isAllowedImageUrl } from '../src/images.js';
import {
  catchGuideErrorAsync,
  createFetchMock,
} from './helpers.js';

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const WEBP = [
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
];

const IMAGE_URL = 'https://sns-webpic-qc.xhscdn.com/cover.jpg';

function imageResponse(bytes: readonly number[], contentType = 'image/jpeg'): Response {
  return new Response(Uint8Array.from(bytes), {
    status: 200,
    headers: { 'content-type': contentType },
  });
}

describe('isAllowedImageUrl', () => {
  it.each([
    ['https://sns-webpic-qc.xhscdn.com/a.jpg', true],
    ['https://xhscdn.com/a.jpg', true],
    ['https://www.xiaohongshu.com/a.jpg', true],
    ['http://sns-webpic-qc.xhscdn.com/a.jpg', false],
    ['https://evil.example/a.jpg', false],
    ['https://xhscdn.com.evil.example/a.jpg', false],
    ['https://user:pass@sns-webpic-qc.xhscdn.com/a.jpg', false],
    ['not a url', false],
  ])('%s → %s', (rawUrl, allowed) => {
    let result: boolean;
    try {
      result = isAllowedImageUrl(new URL(rawUrl));
    } catch {
      result = false;
    }
    expect(result).toBe(allowed);
  });
});

describe('downloadImage', () => {
  it.each([
    ['jpg', 'image/jpeg', JPEG],
    ['png', 'image/png', PNG],
    ['webp', 'image/webp', WEBP],
  ] as const)('根据真实文件头识别 %s', async (extension, contentType, bytes) => {
    const mock = createFetchMock(() => imageResponse(bytes, contentType));
    const downloaded = await downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl });
    expect(downloaded.extension).toBe(extension);
    expect(downloaded.contentType).toBe(contentType);
    expect(downloaded.bytes.equals(Buffer.from(bytes))).toBe(true);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.url).toBe(IMAGE_URL);
    expect(mock.calls[0]!.init?.redirect).toBe('manual');
  });

  it('Content-Type 缺失时仍用 JPEG 魔数兜底', async () => {
    const mock = createFetchMock(
      () => new Response(Uint8Array.from(JPEG), { status: 200 }),
    );
    const downloaded = await downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl });
    expect(downloaded.extension).toBe('jpg');
    expect(downloaded.contentType).toBe('image/jpeg');
  });

  it.each([
    'https://evil.example/a.jpg',
    'https://xhscdn.com.evil.example/a.jpg',
    'https://user:pass@sns-webpic-qc.xhscdn.com/a.jpg',
  ])('拒绝非允许图片地址 %s，且不发起请求', async (url) => {
    const mock = createFetchMock(() => {
      throw new Error('不应请求不允许的域名');
    });
    const error = await catchGuideErrorAsync(() => downloadImage(url, { fetchImpl: mock.fetchImpl }));
    expect(error.code).toBe('UNSUPPORTED_URL');
    expect(mock.calls).toHaveLength(0);
  });

  it('http 的小红书 CDN 地址先升级为 https 再下载', async () => {
    const mock = createFetchMock(() => imageResponse(JPEG));
    const downloaded = await downloadImage('http://sns-webpic-qc.xhscdn.com/a.jpg', {
      fetchImpl: mock.fetchImpl,
    });
    expect(downloaded.extension).toBe('jpg');
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.url).toBe('https://sns-webpic-qc.xhscdn.com/a.jpg');
  });

  it('拒绝 Content-Type 为 HTML 的响应', async () => {
    const mock = createFetchMock(
      () =>
        new Response('<html>blocked</html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    );
    const error = await catchGuideErrorAsync(() =>
      downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('PARSE_FAILED');
    expect(mock.calls).toHaveLength(1);
  });

  it('拒绝伪装成 image/jpeg 的 HTML 响应', async () => {
    const mock = createFetchMock(
      () =>
        new Response('<html>blocked</html>', {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        }),
    );
    const error = await catchGuideErrorAsync(() =>
      downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('PARSE_FAILED');
  });

  it('响应体超过 maxBytes 时抛出 LIMIT', async () => {
    const mock = createFetchMock(() => imageResponse(JPEG));
    const error = await catchGuideErrorAsync(() =>
      downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl, maxBytes: 4 }),
    );
    expect(error.code).toBe('LIMIT');
  });

  it('图片重定向到非小红书域名时拒绝', async () => {
    const mock = createFetchMock(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/pic.jpg' },
        }),
    );
    const error = await catchGuideErrorAsync(() =>
      downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('UNSUPPORTED_URL');
    expect(mock.calls).toHaveLength(1);
  });

  it('空响应体抛出 PARSE_FAILED', async () => {
    const mock = createFetchMock(
      () => new Response(new Uint8Array(), { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    );
    const error = await catchGuideErrorAsync(() =>
      downloadImage(IMAGE_URL, { fetchImpl: mock.fetchImpl }),
    );
    expect(error.code).toBe('PARSE_FAILED');
  });
});
