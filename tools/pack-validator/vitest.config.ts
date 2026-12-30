import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // 单测直接跑 core 的 TS 源码；构建后的 CLI 走 @lvyou/core 的 dist。
      '@lvyou/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    pool: 'threads',
  },
});
