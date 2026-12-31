import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../src/config.js';
import { createGatewayServer } from '../src/server.js';
import { GraphChatService } from '../src/graph-chat.js';
import { GraphFeedService } from '../src/graph-feed.js';
import type { GraphFeedJob } from '../src/graph-feed.js';
import type { GuideService } from '../src/service.js';
import type { GuideConfig } from '../src/types.js';
import { createGraphFixture } from './graph-fixture.js';
import type { GraphFixture } from './graph-fixture.js';

const TOKEN = 'test-gateway-token-only';
let closeServer: (() => Promise<void>) | null = null;

afterEach(async () => {
  await closeServer?.();
  closeServer = null;
});

function configFor(fixture: GraphFixture): GuideConfig {
  const base = loadConfig({
    XHS_GUIDE_DATA_DIR: fixture.dataDir,
    XHS_GUIDE_CONFIG_FILE: path.join(fixture.dataDir, 'missing-config.json'),
  });
  return { ...base, graphRepoRoot: fixture.repoRoot, llm: null };
}

function makeJob(overrides: Partial<GraphFeedJob> = {}): GraphFeedJob {
  return {
    id: 'a'.repeat(32),
    status: 'queued',
    url: 'https://xhslink.com/o/test',
    noteId: null,
    articleId: null,
    title: null,
    routeCount: null,
    duplicate: false,
    error: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
    ...overrides,
  };
}

interface ServeOptions {
  fixture: GraphFixture;
  feed?: Partial<GraphFeedService>;
  chat?: GraphChatService;
}

async function serve(options: ServeOptions): Promise<string> {
  const server = createGatewayServer({
    service: { sessionStatus: () => ({ configured: false }) } as unknown as GuideService,
    config: configFor(options.fixture),
    token: TOKEN,
    log: () => {},
    ...(options.feed ? { graphFeed: options.feed as GraphFeedService } : {}),
    ...(options.chat ? { graphChat: options.chat } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closeServer = () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function postJson(url: string, body: unknown, token: string | null = TOKEN): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('graph HTTP endpoints', () => {
  it('图库接口需要网关 Token，健康摘要不返回模型密钥', async () => {
    const fixture = createGraphFixture();
    try {
      const base = await serve({ fixture });
      const unauthorized = await fetch(`${base}/v1/health`);
      expect(unauthorized.status).toBe(401);
      const unauthorizedBody = (await unauthorized.json()) as { error: { code: string } };
      expect(unauthorizedBody.error.code).toBe('UNAUTHENTICATED');

      const health = await fetch(`${base}/v1/health`, { headers: { 'x-lvyou-token': TOKEN } });
      expect(health.status).toBe(200);
      const healthBody = (await health.json()) as Record<string, unknown> & { llmConfigured: boolean };
      expect(healthBody.llmConfigured).toBe(false);
      expect(healthBody).toHaveProperty('graphConfigured');
      expect(healthBody).toHaveProperty('graphReady');
      const raw = JSON.stringify(healthBody);
      expect(raw).not.toContain('apiKey');
      expect(raw).not.toContain('sk-test');
    } finally {
      fixture.cleanup();
    }
  });

  it('POST /v1/graph/chat 无链接时返回确定性路线方案', async () => {
    const fixture = createGraphFixture();
    try {
      const feed = { submit: vi.fn() } as unknown as GraphFeedService;
      const chat = new GraphChatService({ config: configFor(fixture), feed });
      const base = await serve({ fixture, chat });
      const response = await postJson(`${base}/v1/graph/chat`, { message: '重庆3天，少走路，想吃火锅，住解放碑' });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        type: string;
        answer: string;
        plan: { dayList: unknown[] };
        spec: { city: string; days: number };
      };
      expect(body.type).toBe('route-plan');
      expect(body.spec).toMatchObject({ city: '重庆', days: 3 });
      expect(body.plan.dayList).toHaveLength(3);
      expect(body.answer).toContain('Day1');
      expect(feed.submit).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it('POST /v1/graph/chat 空消息返回 400 可读错误', async () => {
    const fixture = createGraphFixture();
    try {
      const chat = new GraphChatService({
        config: configFor(fixture),
        feed: { submit: vi.fn() } as unknown as GraphFeedService,
      });
      const base = await serve({ fixture, chat });
      const response = await postJson(`${base}/v1/graph/chat`, { message: '' });
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('BAD_REQUEST');
      expect(body.error.message).toContain('message');
    } finally {
      fixture.cleanup();
    }
  });

  it('POST /v1/graph/feed 新任务返回 202，任务可按 id 查询', async () => {
    const fixture = createGraphFixture();
    try {
      const job = makeJob();
      const feed = {
        submit: vi.fn(async () => ({ duplicate: false as const, job })),
        getJob: vi.fn(async (id: string) => ({ ...job, id, status: 'reading' as const })),
      };
      const base = await serve({ fixture, feed });
      const created = await postJson(`${base}/v1/graph/feed`, { url: job.url });
      expect(created.status).toBe(202);
      expect((await created.json()) as unknown).toEqual({ job });
      expect(feed.submit).toHaveBeenCalledWith(job.url);

      const fetched = await fetch(`${base}/v1/graph/feed/${job.id}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(fetched.status).toBe(200);
      const fetchedBody = (await fetched.json()) as { job: { id: string; status: string } };
      expect(fetchedBody.job).toMatchObject({ id: job.id, status: 'reading' });
      expect(feed.getJob).toHaveBeenCalledWith(job.id);

      const badId = await fetch(`${base}/v1/graph/feed/not-a-job-id`, { headers: { authorization: `Bearer ${TOKEN}` } });
      expect(badId.status).toBe(404);
    } finally {
      fixture.cleanup();
    }
  });

  it('POST /v1/graph/feed 已入库返回 200 duplicate，活跃任务也返回 200', async () => {
    const fixture = createGraphFixture();
    try {
      const job = makeJob();
      const submit = vi
        .fn()
        .mockResolvedValueOnce({ duplicate: true, articleId: 'note-1', routeCount: 2, message: '已入库' })
        .mockResolvedValueOnce({ duplicate: true, job, message: '任务进行中' });
      const base = await serve({ fixture, feed: { submit } as unknown as GraphFeedService });
      const stored = await postJson(`${base}/v1/graph/feed`, { url: 'https://xhslink.com/o/one' });
      expect(stored.status).toBe(200);
      expect((await stored.json()) as unknown).toMatchObject({
        duplicate: true,
        articleId: 'note-1',
        routeCount: 2,
      });

      const active = await postJson(`${base}/v1/graph/feed`, { url: 'https://xhslink.com/o/two' });
      expect(active.status).toBe(200);
      const activeBody = (await active.json()) as { duplicate: boolean; job: GraphFeedJob };
      expect(activeBody.duplicate).toBe(true);
      expect(activeBody.job.id).toBe(job.id);
    } finally {
      fixture.cleanup();
    }
  });

  it('POST /v1/graph/feed 缺少 url 返回 400，未启用服务返回 CONFIG', async () => {
    const fixture = createGraphFixture();
    try {
      const base = await serve({ fixture, feed: { submit: vi.fn() } as unknown as GraphFeedService });
      const missing = await postJson(`${base}/v1/graph/feed`, {});
      expect(missing.status).toBe(400);
      const missingBody = (await missing.json()) as { error: { code: string } };
      expect(missingBody.error.code).toBe('BAD_REQUEST');

      const disabledBase = await serve({ fixture });
      const disabled = await postJson(`${disabledBase}/v1/graph/feed`, { url: 'https://xhslink.com/o/x' });
      expect(disabled.status).toBe(500);
      const disabledBody = (await disabled.json()) as { error: { code: string } };
      expect(disabledBody.error.code).toBe('CONFIG');
    } finally {
      fixture.cleanup();
    }
  });

  it('未配置模型时 HTTP 投喂返回 503，提示手动配置 config.json', async () => {
    const fixture = createGraphFixture();
    try {
      const noteId = 'dddddddddddddddddddddddd';
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId,
          xsecToken: '',
          xsecSource: '',
          url: `https://www.xiaohongshu.com/explore/${noteId}`,
        })),
        downloadNoteImages: vi.fn(),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const feed = new GraphFeedService({ config: configFor(fixture), service, llm: null });
      await feed.init();
      const base = await serve({ fixture, feed });
      const response = await postJson(`${base}/v1/graph/feed`, { url: `https://www.xiaohongshu.com/explore/${noteId}` });
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error: { code: string; message: string; retryable: boolean } };
      expect(body.error.code).toBe('LLM_NOT_CONFIGURED');
      expect(body.error.message).toContain('模型');
      expect(body.error.retryable).toBe(false);
      expect(service.downloadNoteImages).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it('GET /v1/graph/snapshot 返回当前图快照，未提交 JSON 返回 404', async () => {
    const fixture = createGraphFixture();
    try {
      const base = await serve({ fixture });
      const response = await fetch(`${base}/v1/graph/snapshot`, { headers: { authorization: `Bearer ${TOKEN}` } });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const snapshot = (await response.json()) as { routes?: Record<string, unknown[]> };
      expect(snapshot.routes).toBeTypeOf('object');

      const wrongMethod = await fetch(`${base}/v1/graph/snapshot`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: '{}',
      });
      expect(wrongMethod.status).toBe(404);

      const chat = new GraphChatService({ config: configFor(fixture), feed: { submit: vi.fn() } as unknown as GraphFeedService });
      const chatBase = await serve({ fixture, chat });
      const noToken = await postJson(`${chatBase}/v1/graph/chat`, { message: '重庆3天' }, null);
      expect(noToken.status).toBe(401);
    } finally {
      fixture.cleanup();
    }
  });
});
