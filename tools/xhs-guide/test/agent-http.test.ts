import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../src/config.js';
import { createGatewayServer } from '../src/server.js';
import { AgentService } from '../src/agent-runtime.js';
import { GraphChatService } from '../src/graph-chat.js';
import type { GraphFeedService } from '../src/graph-feed.js';
import type { GuideService } from '../src/service.js';
import type { GuideConfig } from '../src/types.js';
import { createGraphFixture } from './graph-fixture.js';
import type { GraphFixture } from './graph-fixture.js';

const TOKEN = 'test-agent-token-only';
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

async function serve(fixture: GraphFixture): Promise<{ base: string; agent: AgentService }> {
  const config = configFor(fixture);
  const feed = {
    submit: async () => {
      throw new Error('not used');
    },
    getJob: async () => {
      throw new Error('not used');
    },
  } as unknown as Pick<GraphFeedService, 'submit' | 'getJob'>;
  const chat = new GraphChatService({ config, feed: feed as unknown as GraphFeedService });
  const agent = new AgentService({ config, feed, chat, llm: null, log: () => {} });
  await agent.init();
  const server = createGatewayServer({
    service: { sessionStatus: () => ({ configured: false }) } as unknown as GuideService,
    config,
    token: TOKEN,
    log: () => {},
    agent,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closeServer = () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, agent };
}

function request(base: string, method: string, pathname: string, body?: unknown, token: string | null = TOKEN) {
  return fetch(`${base}${pathname}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function waitRunEnd(base: string, sessionId: string, cursor: number, runId: string) {
  const deadline = Date.now() + 8000;
  let after = cursor;
  const collected: Array<{ seq: number; type: string; runId?: string; name?: string }> = [];
  for (;;) {
    const response = await request(base, 'GET', `/v1/agent/sessions/${sessionId}/events?afterSeq=${after}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      events: Array<{ seq: number; type: string; runId?: string; name?: string }>;
      running: boolean;
      cursor: number;
    };
    collected.push(...body.events);
    if (body.events.some((event) => event.type === 'run_end' && event.runId === runId)) {
      return { ...body, events: collected };
    }
    after = body.cursor;
    if (Date.now() > deadline) throw new Error('等待 run_end 超时');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('agent session HTTP API', () => {
  it('会话 CRUD、消息、事件轮询、重命名、fork 与删除全链路', async () => {
    const fixture = createGraphFixture();
    try {
      const { base } = await serve(fixture);
      const unauthorized = await request(base, 'GET', '/v1/agent/sessions', undefined, null);
      expect(unauthorized.status).toBe(401);

      const created = await request(base, 'POST', '/v1/agent/sessions', { title: '测试会话' });
      expect(created.status).toBe(201);
      const { session } = (await created.json()) as { session: { id: string; title: string } };
      expect(session.title).toBe('测试会话');

      const list = await request(base, 'GET', '/v1/agent/sessions');
      expect(list.status).toBe(200);
      const listBody = (await list.json()) as { sessions: Array<{ id: string }> };
      expect(listBody.sessions.map((item) => item.id)).toContain(session.id);

      const message = await request(base, 'POST', `/v1/agent/sessions/${session.id}/messages`, {
        text: '重庆2天，想吃火锅',
      });
      expect(message.status).toBe(202);
      const started = (await message.json()) as { runId: string; sessionId: string; cursor: number };
      expect(started.sessionId).toBe(session.id);
      const ended = await waitRunEnd(base, session.id, started.cursor, started.runId);
      expect(ended.events.some((event) => event.type === 'tool_result')).toBe(true);
      expect(ended.running).toBe(false);

      const detail = await request(base, 'GET', `/v1/agent/sessions/${session.id}`);
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as {
        session: { messageCount: number; running: boolean };
        entries: Array<{ type: string }>;
        cursor: number;
        latestEventSeq: number;
      };
      expect(detailBody.session.messageCount).toBe(2);
      expect(detailBody.session.running).toBe(false);
      expect(detailBody.entries.filter((entry) => entry.type === 'message')).toHaveLength(2);
      expect(detailBody.cursor).toBe(detailBody.latestEventSeq);

      const renamed = await request(base, 'POST', `/v1/agent/sessions/${session.id}/rename`, { title: '重庆两日' });
      expect(renamed.status).toBe(200);
      expect(((await renamed.json()) as { session: { title: string } }).session.title).toBe('重庆两日');
      const patched = await request(base, 'PATCH', `/v1/agent/sessions/${session.id}`, { title: '重庆路线' });
      expect(patched.status).toBe(200);

      const forked = await request(base, 'POST', `/v1/agent/sessions/${session.id}/fork`);
      expect(forked.status).toBe(201);
      const forkSession = ((await forked.json()) as { session: { id: string } }).session;
      expect(forkSession.id).not.toBe(session.id);

      const deleted = await request(base, 'DELETE', `/v1/agent/sessions/${forkSession.id}`);
      expect(deleted.status).toBe(200);
      const after = await request(base, 'GET', `/v1/agent/sessions/${forkSession.id}`);
      expect(after.status).toBe(404);
    } finally {
      fixture.cleanup();
    }
  });

  it('参数错误与未知会话返回可读错误', async () => {
    const fixture = createGraphFixture();
    try {
      const { base } = await serve(fixture);
      const created = await request(base, 'POST', '/v1/agent/sessions', {});
      const session = ((await created.json()) as { session: { id: string } }).session;
      const empty = await request(base, 'POST', `/v1/agent/sessions/${session.id}/messages`, { text: '  ' });
      expect(empty.status).toBe(400);
      const badCursor = await request(base, 'GET', `/v1/agent/sessions/${session.id}/events?afterSeq=-1`);
      expect(badCursor.status).toBe(400);
      const unknown = await request(base, 'GET', '/v1/agent/sessions/00000000-0000-4000-8000-000000000000');
      expect(unknown.status).toBe(404);
      const unknownBody = (await unknown.json()) as { error: { code: string } };
      expect(unknownBody.error.code).toBe('NOT_FOUND');
      const emptyTitle = await request(base, 'POST', `/v1/agent/sessions/${session.id}/rename`, { title: '' });
      expect(emptyTitle.status).toBe(400);
    } finally {
      fixture.cleanup();
    }
  });
});
