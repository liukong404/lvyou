import { setTimeout as delay } from 'node:timers/promises';
import { SerialRateLimiter } from './limiter.js';

export interface GeocodePoint {
  lng: number;
  lat: number;
}

export interface GeocodeProvider {
  lookup(name: string, cityName: string): Promise<GeocodePoint | null>;
}

interface AmapResponse {
  status?: string;
  geocodes?: Array<{ location?: unknown }>;
}

/**
 * 可选的高德 Web 服务地理编码（GCJ-02，正好匹配 Trip Pack）。
 * 只有配置 XHS_AMAP_KEY 才启用；无 key、额度不足或无法确定时返回 null，绝不塞城市中心坐标冒充地点。
 */
export class AmapGeocoder implements GeocodeProvider {
  private readonly limiter: SerialRateLimiter;

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => delay(ms),
  ) {
    this.limiter = new SerialRateLimiter(350, Date.now, this.sleep);
  }

  async lookup(name: string, cityName: string): Promise<GeocodePoint | null> {
    const url = new URL('https://restapi.amap.com/v3/geocode/geo');
    url.searchParams.set('key', this.apiKey);
    url.searchParams.set('address', name);
    url.searchParams.set('city', cityName);
    url.searchParams.set('output', 'JSON');
    let response: Response;
    try {
      response = await this.limiter.run(() =>
        this.fetchImpl(url.toString(), {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        }),
      );
    } catch {
      return null;
    }
    if (!response.ok) return null;
    let payload: AmapResponse;
    try {
      payload = (await response.json()) as AmapResponse;
    } catch {
      return null;
    }
    if (payload.status !== '1' || !Array.isArray(payload.geocodes)) return null;
    const location = payload.geocodes[0]?.location;
    if (typeof location !== 'string') return null;
    const [lngText, latText] = location.split(',');
    const lng = Number(lngText);
    const lat = Number(latText);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (lng < 73 || lng > 136 || lat < 3 || lat > 54) return null;
    return { lng, lat };
  }
}
