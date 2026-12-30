import { describe, expect, it } from 'vitest';
import { MemoryCache, SerialRateLimiter } from '../src/limiter.js';

describe('SerialRateLimiter', () => {
  it('串行执行任务，并保证两次开始之间的最小间隔', async () => {
    let now = 1_000;
    const sleeps: number[] = [];
    const events: string[] = [];
    const limiter = new SerialRateLimiter(
      100,
      () => now,
      async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    );

    const task = (index: number) =>
      limiter.run(async () => {
        events.push(`start-${index}`);
        await Promise.resolve();
        events.push(`end-${index}`);
        return index;
      });

    const results = await Promise.all([task(1), task(2), task(3)]);
    expect(results).toEqual([1, 2, 3]);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3']);
    expect(sleeps).toEqual([100, 100]);
  });

  it('任务并发提交时也不会同时执行', async () => {
    const limiter = new SerialRateLimiter(0, () => 1_000, async () => {});
    let active = 0;
    let maxActive = 0;
    const task = () =>
      limiter.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
      });
    await Promise.all([task(), task(), task(), task()]);
    expect(maxActive).toBe(1);
  });

  it('前一个任务失败不会阻塞后续任务', async () => {
    let now = 1_000;
    const sleeps: number[] = [];
    const limiter = new SerialRateLimiter(
      100,
      () => now,
      async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    );

    await expect(
      limiter.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(limiter.run(async () => 42)).resolves.toBe(42);
    expect(sleeps).toEqual([100]);
  });
});

describe('MemoryCache', () => {
  it('未过期时命中，到期边界立即失效', () => {
    let now = 1_000;
    const cache = new MemoryCache<number>(100, () => now);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);

    now = 1_099;
    expect(cache.get('a')).toBe(1);
    now = 1_100;
    expect(cache.get('a')).toBeUndefined();
  });

  it('ttl <= 0 不写入缓存', () => {
    const cache = new MemoryCache<number>(0, () => 1_000);
    cache.set('a', 1);
    expect(cache.get('a')).toBeUndefined();
  });

  it('clear 会清空已有条目', () => {
    let now = 1_000;
    const cache = new MemoryCache<string>(1_000, () => now);
    cache.set('a', 'value');
    cache.clear();
    expect(cache.get('a')).toBeUndefined();
    now += 1;
    expect(cache.get('a')).toBeUndefined();
  });
});
