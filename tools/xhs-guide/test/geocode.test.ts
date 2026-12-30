import { afterEach, describe, expect, it, vi } from 'vitest';
import { AmapGeocoder } from '../src/geocode.js';
import { createFetchMock, jsonResponse } from './helpers.js';

const API_KEY = 'unit-test-amap-key';

function makeGeocoder(
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void> = async () => {},
  timeoutMs = 5_000,
) {
  return new AmapGeocoder(API_KEY, fetchImpl, timeoutMs, sleep);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AmapGeocoder', () => {
  it('按高德 Web 服务契约请求，并返回 GCJ-02 经纬度', async () => {
    const mock = createFetchMock(() =>
      jsonResponse({ status: '1', geocodes: [{ location: '106.551556,29.563009' }] }),
    );
    const geocoder = makeGeocoder(mock.fetchImpl);

    await expect(geocoder.lookup('解放碑', '重庆')).resolves.toEqual({
      lng: 106.551556,
      lat: 29.563009,
    });

    expect(mock.calls).toHaveLength(1);
    const call = mock.calls[0]!;
    const url = new URL(call.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://restapi.amap.com/v3/geocode/geo');
    expect(url.searchParams.get('key')).toBe(API_KEY);
    expect(url.searchParams.get('address')).toBe('解放碑');
    expect(url.searchParams.get('city')).toBe('重庆');
    expect(url.searchParams.get('output')).toBe('JSON');
    expect(call.init?.method).toBe('GET');
    expect((call.init?.headers as Record<string, string>).accept).toBe('application/json');
    expect(call.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['73,3', '136,54'])('接受边界内的坐标 %s', async (location) => {
    const mock = createFetchMock(() => jsonResponse({ status: '1', geocodes: [{ location }] }));
    const geocoder = makeGeocoder(mock.fetchImpl);

    await expect(geocoder.lookup('边界点', '重庆')).resolves.toEqual({
      lng: Number(location.split(',')[0]),
      lat: Number(location.split(',')[1]),
    });
  });

  it.each([
    ['状态非成功', { status: '0', geocodes: [{ location: '106.5,29.5' }] }],
    ['geocodes 不是数组', { status: '1', geocodes: '106.5,29.5' }],
    ['没有地理编码结果', { status: '1', geocodes: [] }],
    ['缺少 location', { status: '1', geocodes: [{}] }],
    ['location 不是字符串', { status: '1', geocodes: [{ location: 106.5 }] }],
    ['经纬度不是数字', { status: '1', geocodes: [{ location: '106.5,unknown' }] }],
    ['经度越界', { status: '1', geocodes: [{ location: '72.99,30' }] }],
    ['经度过大', { status: '1', geocodes: [{ location: '136.01,30' }] }],
    ['纬度越界', { status: '1', geocodes: [{ location: '106,2.99' }] }],
    ['纬度大于范围', { status: '1', geocodes: [{ location: '106,54.01' }] }],
    ['location 只有一段', { status: '1', geocodes: [{ location: '106' }] }],
  ])('%s时返回 null，不用城市中心坐标代替', async (_name, payload) => {
    const mock = createFetchMock(() => jsonResponse(payload));
    const geocoder = makeGeocoder(mock.fetchImpl);

    await expect(geocoder.lookup('不确定的地点', '重庆')).resolves.toBeNull();
  });

  it('上游抛出网络异常时返回 null', async () => {
    const mock = createFetchMock(() => {
      throw new Error('连接被拒绝');
    });
    const geocoder = makeGeocoder(mock.fetchImpl);

    await expect(geocoder.lookup('解放碑', '重庆')).resolves.toBeNull();
  });

  it('HTTP 非成功状态和非法 JSON 都返回 null', async () => {
    const httpError = createFetchMock(() => new Response('quota exceeded', { status: 400 }));
    await expect(makeGeocoder(httpError.fetchImpl).lookup('解放碑', '重庆')).resolves.toBeNull();

    const invalidJson = createFetchMock(
      () =>
        new Response('<html>not json</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    await expect(makeGeocoder(invalidJson.fetchImpl).lookup('解放碑', '重庆')).resolves.toBeNull();
  });

  it('并发查询串行发出，并按最小间隔等待', async () => {
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const sleeps: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return jsonResponse({
        status: '1',
        geocodes: [{ location: `106,${30 + calls}` }],
      });
    }) as typeof fetch;
    const geocoder = makeGeocoder(fetchImpl, async (ms) => {
      sleeps.push(ms);
      now += ms;
    });

    const results = await Promise.all([
      geocoder.lookup('第一个地点', '重庆'),
      geocoder.lookup('第二个地点', '重庆'),
      geocoder.lookup('第三个地点', '重庆'),
    ]);

    expect(results).toHaveLength(3);
    expect(results.every((point) => point !== null)).toBe(true);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([350, 350]);
  });
});
