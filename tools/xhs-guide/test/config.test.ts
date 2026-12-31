import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configSummary, loadConfig } from '../src/config.js';

function withConfig(content: string): { file: string; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lvyou-config-test-'));
  const file = path.join(dir, 'config.json');
  writeFileSync(file, content, 'utf8');
  return { file, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('loadConfig', () => {
  it('空环境变量时使用默认值', () => {
    const config = loadConfig({});
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(38_765);
    expect(config.dataDir).toBe(path.join(os.homedir(), '.lvyou', 'xhs-guide'));
    expect(config.token).toBeNull();
    expect(config.envCookie).toBeNull();
    expect(config.llm).toBeNull();
    expect(config.amapKey).toBeNull();
    expect(config.allowedOrigins).toEqual([]);
    expect(config.requestTimeoutMs).toBe(15_000);
    expect(config.minRequestIntervalMs).toBe(1_200);
    expect(config.cacheTtlMs).toBe(180_000);
    expect(config.imageProxyTtlMs).toBe(600_000);
  });

  it('XHS_LIBRARY_DIR 指向本地素材库根目录', () => {
    const config = loadConfig({ XHS_LIBRARY_DIR: 'library-dir-for-test' });
    expect(config.libraryDir).toBe(path.resolve('library-dir-for-test'));
  });

  it('读取并规范化显式配置', () => {
    const apiKey = 'sk-test-only-not-a-real-key';
    const config = loadConfig({
      XHS_GUIDE_HOST: '0.0.0.0',
      XHS_GUIDE_PORT: '8080',
      XHS_GUIDE_DATA_DIR: 'data-dir-for-test',
      XHS_LLM_BASE_URL: 'https://llm.example.test/v1///',
      XHS_LLM_API_KEY: apiKey,
      XHS_LLM_MODEL: 'test-model',
      XHS_LLM_TIMEOUT_MS: '30000',
      XHS_GUIDE_TOKEN: 'gateway-token-for-test',
      XHS_COOKIE: 'a1=fake-a1; web_session=fake-session',
      XHS_AMAP_KEY: 'amap-key-for-test',
      XHS_GUIDE_ALLOWED_ORIGINS: ' https://a.example , http://localhost:5173 ,, ',
      XHS_REQUEST_TIMEOUT_MS: '1234',
      XHS_MIN_INTERVAL_MS: '10',
      XHS_CACHE_TTL_MS: '2000',
      XHS_IMAGE_TTL_MS: '3000',
    });

    expect(config.host).toBe('0.0.0.0');
    expect(config.port).toBe(8080);
    expect(config.dataDir).toBe(path.resolve('data-dir-for-test'));
    expect(config.token).toBe('gateway-token-for-test');
    expect(config.envCookie).toBe('a1=fake-a1; web_session=fake-session');
    expect(config.amapKey).toBe('amap-key-for-test');
    expect(config.allowedOrigins).toEqual(['https://a.example', 'http://localhost:5173']);
    expect(config.requestTimeoutMs).toBe(1_234);
    expect(config.minRequestIntervalMs).toBe(10);
    expect(config.cacheTtlMs).toBe(2_000);
    expect(config.imageProxyTtlMs).toBe(3_000);
    expect(config.llm).toEqual({
      baseUrl: 'https://llm.example.test/v1',
      apiKey,
      model: 'test-model',
      timeoutMs: 30_000,
    });
  });

  it('LLM 的 baseUrl / apiKey / model 三项缺一不可', () => {
    const complete: Record<string, string> = {
      XHS_LLM_BASE_URL: 'https://llm.example.test/v1',
      XHS_LLM_API_KEY: 'sk-test-only-not-a-real-key',
      XHS_LLM_MODEL: 'test-model',
    };
    for (const missing of ['XHS_LLM_BASE_URL', 'XHS_LLM_API_KEY', 'XHS_LLM_MODEL'] as const) {
      const env = { ...complete };
      delete env[missing];
      expect(loadConfig(env).llm).toBeNull();
    }
    expect(loadConfig(complete).llm).not.toBeNull();
  });

  it('configSummary 只暴露配置状态，不输出 API Key、Cookie 或网关 token', () => {
    const apiKey = 'sk-test-only-not-a-real-key';
    const summary = configSummary(
      loadConfig({
        XHS_LLM_BASE_URL: 'https://llm.example.test/v1',
        XHS_LLM_API_KEY: apiKey,
        XHS_LLM_MODEL: 'test-model',
        XHS_GUIDE_TOKEN: 'gateway-token-for-test',
        XHS_COOKIE: 'a1=fake-a1; web_session=fake-session',
      }),
    );
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain(apiKey);
    expect(serialized).not.toContain('gateway-token-for-test');
    expect(serialized).not.toContain('fake-session');
    expect(serialized).not.toContain('a1=fake-a1');
    expect(Object.keys(summary)).not.toContain('apiKey');
    expect(summary).toMatchObject({
      llmConfigured: true,
      llmModel: 'test-model',
      cookieFromEnv: true,
      gatewayTokenFromEnv: true,
      amapConfigured: false,
    });
  });

  it('非数字、零、负数和小数端口抛出可读错误', () => {
    for (const value of ['abc', '0', '-1', '3.5']) {
      expect(() => loadConfig({ XHS_GUIDE_PORT: value })).toThrow(/XHS_GUIDE_PORT 必须是正整数/);
    }
  });

  it('拒绝超出 1-65535 范围的端口', () => {
    expect(() => loadConfig({ XHS_GUIDE_PORT: '65536' })).toThrow();
    expect(() => loadConfig({ XHS_GUIDE_PORT: '70000' })).toThrow();
  });

  it('空白端口值回退默认值', () => {
    expect(loadConfig({ XHS_GUIDE_PORT: '   ' }).port).toBe(38_765);
  });

  it('从手动配置的本地 JSON 读取模型与图库路径，相对路径按配置文件目录解析', () => {
    const fixture = withConfig(
      JSON.stringify({
        llm: {
          baseUrl: 'https://llm.example.test/v1/',
          apiKey: 'sk-local-config-test-only',
          model: 'vision-test-model',
          timeoutMs: 45_000,
        },
        graph: { repoRoot: '../lvyou-repo' },
      }),
    );
    try {
      const config = loadConfig({ XHS_GUIDE_CONFIG_FILE: fixture.file });
      expect(config.llm).toEqual({
        baseUrl: 'https://llm.example.test/v1',
        apiKey: 'sk-local-config-test-only',
        model: 'vision-test-model',
        timeoutMs: 45_000,
      });
      expect(config.graphRepoRoot).toBe(path.resolve(fixture.dir, '../lvyou-repo'));
      expect(config.configFile).toBe(fixture.file);
    } finally {
      fixture.cleanup();
    }
  });

  it('环境变量优先于本地配置文件，但配置文件路径仍保留作内部状态', () => {
    const fixture = withConfig(
      JSON.stringify({
        llm: { baseUrl: 'https://file.example.test/v1', apiKey: 'file-key-test-only', model: 'file-model' },
      }),
    );
    try {
      const config = loadConfig({
        XHS_GUIDE_CONFIG_FILE: fixture.file,
        XHS_LLM_MODEL: 'env-model',
      });
      expect(config.llm?.baseUrl).toBe('https://file.example.test/v1');
      expect(config.llm?.apiKey).toBe('file-key-test-only');
      expect(config.llm?.model).toBe('env-model');
    } finally {
      fixture.cleanup();
    }
  });

  it('本地配置不完整时不启用模型，而不是带半套配置启动', () => {
    const fixture = withConfig(
      JSON.stringify({ llm: { baseUrl: 'https://llm.example.test/v1', model: 'vision-test-model' } }),
    );
    try {
      expect(loadConfig({ XHS_GUIDE_CONFIG_FILE: fixture.file }).llm).toBeNull();
    } finally {
      fixture.cleanup();
    }
  });

  it('本地配置损坏时报路径错误，不回显文件内容', () => {
    const fixture = withConfig('{"llm":{"apiKey":"leak-me-if-you-dare"');
    try {
      expect(() => loadConfig({ XHS_GUIDE_CONFIG_FILE: fixture.file })).toThrow(
        /模型配置文件无法解析/,
      );
      try {
        loadConfig({ XHS_GUIDE_CONFIG_FILE: fixture.file });
      } catch (error) {
        expect(error instanceof Error ? error.message : String(error)).not.toContain('leak-me-if-you-dare');
      }
    } finally {
      fixture.cleanup();
    }
  });

  it('配置摘要与健康检查素材不暴露本地模型 Key 或 Base URL', () => {
    const fixture = withConfig(
      JSON.stringify({
        llm: {
          baseUrl: 'https://private-llm.example.test/v1',
          apiKey: 'sk-local-config-test-only',
          model: 'vision-test-model',
        },
      }),
    );
    try {
      const summary = configSummary(loadConfig({ XHS_GUIDE_CONFIG_FILE: fixture.file }));
      const serialized = JSON.stringify(summary);
      expect(serialized).not.toContain('sk-local-config-test-only');
      expect(serialized).not.toContain('private-llm.example.test');
      expect(summary).toMatchObject({ llmConfigured: true, llmModel: 'vision-test-model' });
      expect(Object.keys(summary)).not.toContain('llm');
    } finally {
      fixture.cleanup();
    }
  });
});
