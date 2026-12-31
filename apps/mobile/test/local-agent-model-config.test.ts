import { describe, expect, it } from 'vitest';
import {
  LocalModelConfigService,
  MODEL_CONFIG_STORAGE_KEY,
} from '../src/local-agent/model-config';
import { MemoryKeyValueStorage } from '../src/local-agent/storage';

describe('LocalModelConfigService', () => {
  it('保存模型配置并只暴露脱敏后的视图', () => {
    const storage = new MemoryKeyValueStorage();
    const service = new LocalModelConfigService(storage);
    const view = service.save({
      provider: 'custom',
      baseUrl: 'https://example.com/v1/',
      model: 'travel-test',
      apiKey: 'sk-secret-test-key',
    });
    expect(view).toMatchObject({
      configured: true,
      provider: 'custom',
      baseUrl: 'https://example.com/v1',
      model: 'travel-test',
      hasApiKey: true,
    });
    expect(JSON.stringify(view)).not.toContain('sk-secret-test-key');
    expect(storage.get(MODEL_CONFIG_STORAGE_KEY)).toContain('sk-secret-test-key');
    expect(service.getConfig()?.apiKey).toBe('sk-secret-test-key');
  });

  it('同一端点可留空复用 Key，切换端点必须重新填写', () => {
    const storage = new MemoryKeyValueStorage();
    const service = new LocalModelConfigService(storage);
    service.save({
      provider: 'deepseek',
      model: 'deepseek-flash',
      apiKey: 'sk-deepseek-test',
    });
    const reused = service.save({ provider: 'deepseek', model: 'deepseek-flash' });
    expect(reused.configured).toBe(true);
    expect(service.getConfig()?.apiKey).toBe('sk-deepseek-test');

    expect(() =>
      service.save({
        provider: 'custom',
        baseUrl: 'https://another.example.com/v1',
        model: 'other',
      }),
    ).toThrow('请填写 API Key');
  });

  it('校验供应商、地址、Key 与模型名', () => {
    const service = new LocalModelConfigService(new MemoryKeyValueStorage());
    expect(() => service.save({ provider: 'unknown', apiKey: 'sk-12345678' })).toThrow(
      '不支持的模型供应商',
    );
    expect(() =>
      service.save({
        provider: 'custom',
        baseUrl: 'ftp://example.com/v1',
        model: 'x',
        apiKey: 'sk-12345678',
      }),
    ).toThrow('只支持 http/https');
    expect(() =>
      service.save({
        provider: 'custom',
        baseUrl: 'https://example.com/v1',
        model: 'x',
        apiKey: 'short',
      }),
    ).toThrow('API Key 格式不正确');
    expect(() =>
      service.save({
        provider: 'custom',
        baseUrl: 'https://example.com/v1',
        model: ' ',
        apiKey: 'sk-12345678',
      }),
    ).toThrow('模型名称不能为空');
  });

  it('损坏的配置给出可读错误', () => {
    const storage = new MemoryKeyValueStorage();
    storage.set(MODEL_CONFIG_STORAGE_KEY, '{broken');
    const service = new LocalModelConfigService(storage);
    expect(() => service.describe()).toThrow('本地模型配置已损坏');
  });
});
