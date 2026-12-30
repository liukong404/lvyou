import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // 领域包是纯 TS，线程池足够；同时避免在受限环境里 fork 子进程。
    pool: 'threads',
  },
});
