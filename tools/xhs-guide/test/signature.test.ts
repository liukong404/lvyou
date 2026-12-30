import { describe, expect, it } from 'vitest';
import { WorkerSignatureProvider } from '../src/signature.js';

describe('WorkerSignatureProvider（vendor 签名脚本冒烟）', () => {
  it('生成非空的 x-s / x-t / x-s-common（纯本地，无网络）', async () => {
    const provider = new WorkerSignatureProvider(30_000);
    try {
      const signed = await provider.sign({
        api: '/api/sns/web/v1/search/notes',
        data: { keyword: '旅行', page: 1, page_size: 20 },
        a1: 'fake-a1-for-signature-smoke-test',
        method: 'POST',
      });
      expect(signed.xs.length).toBeGreaterThan(100);
      expect(signed.xt.length).toBeGreaterThan(0);
      expect(signed.xsCommon.length).toBeGreaterThan(0);
    } finally {
      await provider.close();
    }
  }, 60_000);
});
