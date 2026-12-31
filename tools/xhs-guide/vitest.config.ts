import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'threads',
    // 图库规划/入库测试在并行跑全量时会变慢（单测 5s 默认超时在 Windows 上偶发抖动）。
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
