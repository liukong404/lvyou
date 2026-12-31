import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../src/config.js';
import { ModelConfigService } from '../src/model-config.js';
import { LlmRuntime } from '../src/llm-runtime.js';
import { MODEL_PROVIDERS, findProvider, providerIdForBaseUrl } from '../src/providers.js';
import { createGatewayServer } from '../src/server.js';
import type { GuideService } from '../src/service.js';
import type { GuideConfig } from '../src/types.js';
import { createGraphFixture } from './graph-fixture.js';
import type { GraphFixture } from './graph-fixture.js';

const SECRET = 'sk-test-secret-key-123456';
const TOKEN = 'test-gateway-token-only';
let closeServer: (() => Promise<void>) | null = null;

afterEach(async () => {
  await closeServer?.();
  closeServer = null;
});

function configFor(fixture: GraphFixture, fileName = 'config.json'): GuideConfig {
  const base = loadConfig({
    XHS_GUIDE_DATA_DIR: fixture.dataDir,
    XHS_GUIDE_CONFIG_FILE: path.join(fixture.dataDir, fileName),
  });
  return { ...base, graphRepoRoot: fixture.repoRoot, llm: null };
}

describe('model providers', () => {
  it('内置 DeepSeek / MiniMax / MiMo 等官方端点与模型', () => {
    const ids = MODEL_PROVIDERS.map((provider) => provider.id);
    for (const id of [
      'deepseek',
      'minimax',
      'minimax-intl',
      'mimo',
      'mimo-token',
      'zhipu',
      'qianwen',
      'kimi',
      'doubao',
      'custom',
    ]) {
      expect(ids).toContain(id);
    }
    expect(findProvider('deepseek')).toMatchObject({
      baseUrl: 'https://api.deepseek.com/v1',
      defaultModel: 'deepseek-flash',
    });
    expect(findProvider('minimax')).toMatchObject({ baseUrl: 'https://api.minimax.cn/v1' });
    expect(findProvider('mimo')).toMatchObject({ baseUrl: 'https://api.xiaomimimo.com/v1' });
    expect(findProvider('mimo-token')).toMatchObject({ baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1' });
    expect(findProvider('mimo')?.models.map((model) => model.id)).toContain('mimo-v2.6-pro');
    expect(findProvider('deepseek')?.models[0]?.vision).toBe(true);
    expect(providerIdForBaseUrl('https://api.minimax.cn/v1/')).toBe('minimax');
  });
});

describe('ModelConfigService', () => {
  it('保存配置：写文件、保留 graph 字段、热切换客户端、返回值不含 Key', async () => {
    const fixture = createGraphFixture();
    try {
      const config = configFor(fixture);
      await writeFile(config.configFilePath!, JSON.stringify({ graph: { repoRoot: fixture.repoRoot }, custom: 1 }), 'utf8');
      const runtime = new LlmRuntime(null);
      const created: unknown[] = [];
      const service = new ModelConfigService({
        config,
        llmRuntime: runtime,
        createClient: (cfg) => {
          const client = { completeJson: vi.fn(async () => ({})) };
          created.push({ cfg, client });
          return client;
        },
      });
      expect(service.describe().configured).toBe(false);

      const view = await service.save({ provider: 'deepseek', apiKey: SECRET });
      expect(view).toMatchObject({
        configured: true,
        provider: 'deepseek',
        providerName: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-flash',
        hasApiKey: true,
      });
      expect(JSON.stringify(view)).not.toContain(SECRET);
      expect(config.llm).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', apiKey: SECRET });
      expect(runtime.configured).toBe(true);
      expect(created).toHaveLength(1);
      expect(runtime.current).toBe((created[0] as { client: unknown }).client);

      const onDisk = JSON.parse(await readFile(config.configFilePath!, 'utf8')) as {
        llm: Record<string, unknown>;
        graph: Record<string, unknown>;
        custom: number;
      };
      expect(onDisk.llm).toMatchObject({ provider: 'deepseek', apiKey: SECRET, model: 'deepseek-flash' });
      expect(onDisk.graph).toEqual({ repoRoot: fixture.repoRoot });
      expect(onDisk.custom).toBe(1);
    } finally {
      fixture.cleanup();
    }
  });

  it('同端点换模型复用 Key；换供应商/端点必须重新填 Key', async () => {
    const fixture = createGraphFixture();
    try {
      const config = configFor(fixture);
      const runtime = new LlmRuntime(null);
      const service = new ModelConfigService({ config, llmRuntime: runtime, createClient: () => ({ completeJson: async () => ({}) }) });
      await service.save({ provider: 'deepseek', apiKey: SECRET });
      const switched = await service.save({ provider: 'deepseek', model: 'deepseek-v4.1-flash', apiKey: '' });
      expect(switched.model).toBe('deepseek-v4.1-flash');
      expect(config.llm?.apiKey).toBe(SECRET);

      await expect(service.save({ provider: 'mimo', apiKey: '' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: '请填写 API Key',
      });
      expect(config.llm?.provider).toBe('deepseek');
    } finally {
      fixture.cleanup();
    }
  });

  it('校验供应商、自定义端点、Key 与超时', async () => {
    const fixture = createGraphFixture();
    try {
      const config = configFor(fixture);
      const runtime = new LlmRuntime(null);
      const service = new ModelConfigService({ config, llmRuntime: runtime, createClient: () => ({ completeJson: async () => ({}) }) });

      await expect(service.save({ provider: 'unknown', apiKey: SECRET })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(service.save({ provider: 'custom', apiKey: SECRET, model: 'm' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: '模型服务地址不能为空',
      });
      await expect(
        service.save({ provider: 'custom', baseUrl: 'ftp://host/v1', model: 'm', apiKey: SECRET }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(service.save({ provider: 'deepseek', apiKey: 'short' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
      await expect(
        service.save({ provider: 'deepseek', apiKey: SECRET, timeoutMs: 500 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(service.save({ provider: 'deepseek', model: '   ' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: '请填写 API Key',
      });

      const custom = await service.save({
        provider: 'custom',
        baseUrl: 'http://127.0.0.1:11434/v1/',
        model: 'qwen3-vl',
        apiKey: SECRET,
        timeoutMs: '20000',
      });
      expect(custom).toMatchObject({
        provider: 'custom',
        providerName: '自定义（OpenAI 兼容）',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen3-vl',
        timeoutMs: 20000,
      });
      expect(service.describe().configured).toBe(true);
    } finally {
      fixture.cleanup();
    }
  });

  it('启动时无文件也能创建配置；损坏的 JSON 不会被覆盖', async () => {
    const fixture = createGraphFixture();
    try {
      const fresh = configFor(fixture, 'nested/config.json');
      const runtime = new LlmRuntime(null);
      const service = new ModelConfigService({ config: fresh, llmRuntime: runtime, createClient: () => ({ completeJson: async () => ({}) }) });
      await service.save({ provider: 'minimax', apiKey: SECRET });
      expect(JSON.parse(await readFile(fresh.configFilePath!, 'utf8')).llm.provider).toBe('minimax');

      const broken = configFor(fixture, 'broken.json');
      await writeFile(broken.configFilePath!, '{not-json', 'utf8');
      const brokenService = new ModelConfigService({ config: broken, llmRuntime: new LlmRuntime(null), createClient: () => ({ completeJson: async () => ({}) }) });
      await expect(brokenService.save({ provider: 'minimax', apiKey: SECRET })).rejects.toMatchObject({ code: 'CONFIG' });
      expect(await readFile(broken.configFilePath!, 'utf8')).toBe('{not-json');
    } finally {
      fixture.cleanup();
    }
  });
});

describe('model config HTTP', () => {
  async function serve(fixture: GraphFixture) {
    const config = configFor(fixture);
    const runtime = new LlmRuntime(null);
    const modelConfig = new ModelConfigService({
      config,
      llmRuntime: runtime,
      createClient: () => ({ completeJson: async () => ({}) }),
    });
    const server = createGatewayServer({
      service: { sessionStatus: () => ({ configured: false }) } as unknown as GuideService,
      config,
      token: TOKEN,
      log: () => {},
      modelConfig,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    const { port } = server.address() as AddressInfo;
    return { base: `http://127.0.0.1:${port}`, config, runtime };
  }

  it('供应商目录、保存配置、health 反映、响应不泄露 Key', async () => {
    const fixture = createGraphFixture();
    try {
      const { base, config, runtime } = await serve(fixture);
      const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
      const unauth = await fetch(`${base}/v1/models/providers`);
      expect(unauth.status).toBe(401);

      const providers = await fetch(`${base}/v1/models/providers`, { headers });
      expect(providers.status).toBe(200);
      const providerBody = (await providers.json()) as { providers: Array<{ id: string; models: Array<{ id: string }> }> };
      expect(providerBody.providers.map((item) => item.id)).toContain('mimo');
      expect(providerBody.providers[0]?.models.length).toBeGreaterThan(0);

      const initial = await fetch(`${base}/v1/models/config`, { headers });
      expect(await initial.json()).toEqual({
        config: {
          configured: false,
          provider: null,
          providerName: null,
          baseUrl: null,
          model: null,
          timeoutMs: null,
          hasApiKey: false,
        },
      });

      const saved = await fetch(`${base}/v1/models/config`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider: 'mimo', apiKey: SECRET }),
      });
      expect(saved.status).toBe(200);
      const savedText = await saved.text();
      expect(savedText).not.toContain(SECRET);
      expect(JSON.parse(savedText)).toMatchObject({
        config: { configured: true, provider: 'mimo', model: 'mimo-v2.6-pro', hasApiKey: true },
      });
      expect(runtime.configured).toBe(true);
      expect(config.llm?.apiKey).toBe(SECRET);

      const health = await fetch(`${base}/v1/health`, { headers });
      expect(await health.json()).toMatchObject({
        llmConfigured: true,
        llmProvider: 'mimo',
        llmModel: 'mimo-v2.6-pro',
      });

      const missingKey = await fetch(`${base}/v1/models/config`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider: 'deepseek' }),
      });
      expect(missingKey.status).toBe(400);
      const errorText = await missingKey.text();
      expect(errorText).toContain('请填写 API Key');
      expect(errorText).not.toContain(SECRET);
      expect(config.llm?.provider).toBe('mimo');
    } finally {
      fixture.cleanup();
    }
  });
});
