import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { AgentSessionStore, branchOf } from '../src/agent-sessions.js';
import { AgentService } from '../src/agent-runtime.js';
import { createAgentTools, loadSkillRegistry } from '../src/agent-tools.js';
import { GraphChatService } from '../src/graph-chat.js';
import type { GraphFeedService } from '../src/graph-feed.js';
import type { GraphChatResult } from '../src/graph-chat.js';
import type { LlmChatClient, LlmChatMessage, LlmClient, LlmToolCall, LlmToolDefinition } from '../src/llm.js';
import type { GuideConfig } from '../src/types.js';
import { createGraphFixture } from './graph-fixture.js';
import type { GraphFixture } from './graph-fixture.js';

function configFor(fixture: GraphFixture, llm: GuideConfig['llm'] = null): GuideConfig {
  const base = loadConfig({
    XHS_GUIDE_DATA_DIR: fixture.dataDir,
    XHS_GUIDE_CONFIG_FILE: path.join(fixture.dataDir, 'missing-config.json'),
  });
  return { ...base, graphRepoRoot: fixture.repoRoot, llm };
}

function feedStub(): Pick<GraphFeedService, 'submit' | 'getJob'> {
  return {
    submit: vi.fn(async () => {
      throw new Error('not used');
    }),
    getJob: vi.fn(async () => {
      throw new Error('not used');
    }),
  } as unknown as Pick<GraphFeedService, 'submit' | 'getJob'>;
}

function chatFor(fixture: GraphFixture): GraphChatService {
  const config = configFor(fixture);
  return new GraphChatService({ config, feed: feedStub() as unknown as GraphFeedService });
}

async function waitForEnd(agent: AgentService, sessionId: string, runId: string, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { events } = await agent.readEvents(sessionId, 0);
    if (events.some((event) => event.type === 'run_end' && event.runId === runId)) return events;
    if (Date.now() > deadline) throw new Error('等待 run_end 超时');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('agent session store', () => {
  it('追加式会话树、活动分支、重命名、fork 与删除', async () => {
    const fixture = createGraphFixture();
    try {
      const store = new AgentSessionStore(path.join(fixture.dataDir, 'agent-sessions'));
      await store.init();
      const session = await store.create();
      const user = await store.appendEntry(session.id, {
        type: 'message',
        role: 'user',
        content: '重庆三天怎么走？',
        visibility: 'chat',
      });
      await store.appendEntry(session.id, {
        type: 'message',
        role: 'assistant',
        content: '先看路线。',
        visibility: 'chat',
        mode: 'model',
      });
      const detail = await store.get(session.id);
      expect(detail.session.title).toBe('重庆三天怎么走？');
      expect(detail.session.messageCount).toBe(2);
      expect(branchOf(detail.entries, detail.session.leafId).map((entry) => entry.id)).toEqual([
        user.id,
        detail.entries[1]!.id,
      ]);

      const renamed = await store.renameSession(session.id, '重庆路线');
      expect(renamed.title).toBe('重庆路线');

      const fork = await store.fork(session.id);
      expect(fork.id).not.toBe(session.id);
      expect(fork.title).toContain('副本');
      expect(fork.messageCount).toBe(2);
      const forkDetail = await store.get(fork.id);
      expect(forkDetail.entries).toHaveLength(2);

      const first = await store.appendEvent(session.id, { type: 'run_start', runId: 'r1' });
      const second = await store.appendEvent(session.id, { type: 'run_end', runId: 'r1', status: 'done' });
      expect(first.seq).toBe(1);
      expect(second.seq).toBe(2);
      expect((await store.readEvents(session.id, 1)).map((event) => event.type)).toEqual(['run_end']);

      await store.remove(fork.id);
      expect((await store.list()).map((item) => item.id)).toEqual([session.id]);
    } finally {
      fixture.cleanup();
    }
  });

  it('网关重启后把运行中的会话标记为 interrupted', async () => {
    const fixture = createGraphFixture();
    try {
      const store = new AgentSessionStore(path.join(fixture.dataDir, 'agent-sessions'));
      await store.init();
      const session = await store.create('中断测试');
      await store.appendEntry(session.id, {
        type: 'message',
        role: 'user',
        content: '继续这条路线',
        visibility: 'chat',
      });
      await store.setRunning(session.id, true, 'run-old');
      await store.appendEvent(session.id, { type: 'run_start', runId: 'run-old' });

      const recovered = await store.recoverInterrupted();
      expect(recovered).toBe(1);
      const detail = await store.get(session.id);
      expect(detail.session.running).toBe(false);
      expect(detail.entries.some((entry) => entry.type === 'run' && entry.status === 'interrupted')).toBe(true);
      const events = await store.readEvents(session.id, 0);
      expect(events.at(-1)).toMatchObject({ type: 'run_end', status: 'interrupted' });
    } finally {
      fixture.cleanup();
    }
  });
});

describe('agent tools and skills', () => {
  it('内置技能可按需加载，工具能从图库读城市', async () => {
    const fixture = createGraphFixture();
    try {
      const skills = loadSkillRegistry();
      expect(skills.list().map((skill) => skill.name)).toEqual([
        'route-planning',
        'xhs-ingest',
        'xhs-search',
      ]);
      const tools = createAgentTools({
        config: configFor(fixture),
        feed: feedStub(),
        chat: { planRoutes: vi.fn() } as unknown as GraphChatService,
        skills,
      });
      expect(tools.map((tool) => tool.name)).toContain('search_routes');
      const loadSkill = tools.find((tool) => tool.name === 'load_skill')!;
      const loaded = await loadSkill.execute({ name: 'route-planning' });
      expect(loaded.ok).toBe(true);
      expect(loaded.summary).toContain('search_routes');
      const cities = tools.find((tool) => tool.name === 'list_cities')!;
      const result = await cities.execute({});
      expect(result.ok).toBe(true);
      expect(result.summary).toContain('重庆');
    } finally {
      fixture.cleanup();
    }
  });
});

describe('agent runtime', () => {
  it('未配置模型时走基础模式：写入多轮会话并产出路线方案事件', async () => {
    const fixture = createGraphFixture();
    try {
      const config = configFor(fixture);
      const agent = new AgentService({
        config,
        feed: feedStub(),
        chat: chatFor(fixture),
        llm: null,
        log: () => {},
      });
      await agent.init();
      const session = await agent.createSession();
      const started = await agent.sendMessage(session.id, '重庆2天，少走路，想吃火锅');
      expect(started.runId).toBeTruthy();
      const events = await waitForEnd(agent, session.id, started.runId);
      expect(events.find((event) => event.type === 'run_end')).toMatchObject({ status: 'done' });
      const planEvent = events.find(
        (event) => event.type === 'tool_result' && event.name === 'search_routes',
      );
      expect(planEvent).toBeTruthy();
      expect((planEvent?.data as { type?: string } | undefined)?.type).toBe('route-plan');

      const detail = await agent.getSession(session.id);
      expect(detail.session.running).toBe(false);
      const messages = detail.entries.filter((entry) => entry.type === 'message');
      expect(messages).toHaveLength(2);
      expect(messages[1]).toMatchObject({ role: 'assistant', mode: 'basic' });

      // 第二轮仍然记得第一轮用户消息（多轮上下文写入同一分支）。
      const secondStarted = await agent.sendMessage(session.id, '那住哪里方便？');
      await waitForEnd(agent, session.id, secondStarted.runId);
      const second = await agent.getSession(session.id);
      expect(second.session.messageCount).toBe(4);
      expect(second.entries.filter((entry) => entry.type === 'message')).toHaveLength(4);
    } finally {
      fixture.cleanup();
    }
  });

  it('模型走工具循环：search_routes 工具结果回到模型并输出最终回答', async () => {
    const fixture = createGraphFixture();
    try {
      let call = 0;
      const captured: LlmChatMessage[][] = [];
      const llm: LlmClient & LlmChatClient = {
        completeJson: vi.fn(async () => ({})),
        chat: vi.fn(async (messages: LlmChatMessage[], _tools?: LlmToolDefinition[], options?: { onText?: (delta: string) => void }) => {
          captured.push(messages.map((message) => ({ ...message })));
          call += 1;
          if (call === 1) {
            const toolCall: LlmToolCall = {
              id: 'call-1',
              type: 'function',
              function: { name: 'search_routes', arguments: JSON.stringify({ query: '重庆2天 美食' }) },
            };
            return { content: '', toolCalls: [toolCall], finishReason: 'tool_calls' };
          }
          options?.onText?.('给你');
          options?.onText?.('排好了');
          return { content: '给你排好了重庆两天的路线。', toolCalls: [], finishReason: 'stop' };
        }),
      };
      const agent = new AgentService({
        config: configFor(fixture),
        feed: feedStub(),
        chat: chatFor(fixture),
        llm,
        log: () => {},
      });
      await agent.init();
      const session = await agent.createSession();
      const started = await agent.sendMessage(session.id, '重庆两天，想吃火锅');
      const events = await waitForEnd(agent, session.id, started.runId);
      expect(events.find((event) => event.type === 'run_end')).toMatchObject({ status: 'done' });
      expect(events.some((event) => event.type === 'tool_call' && event.name === 'search_routes')).toBe(true);
      const toolResult = events.find((event) => event.type === 'tool_result' && event.name === 'search_routes');
      expect(toolResult).toMatchObject({ ok: true });
      expect((toolResult?.data as GraphChatResult | undefined)?.type).toBe('route-plan');
      const assistantEvent = events.find((event) => event.type === 'assistant_message');
      expect(assistantEvent).toMatchObject({ text: '给你排好了重庆两天的路线。', mode: 'model' });
      const deltas = events.filter((event) => event.type === 'assistant_delta').map((event) => event.delta);
      expect(deltas.join('')).toBe('给你排好了');
      expect(captured[1]?.some((message) => message.role === 'tool' && message.tool_call_id === 'call-1')).toBe(true);

      const detail = await agent.getSession(session.id);
      const messages = detail.entries.filter((entry) => entry.type === 'message');
      expect(messages.filter((entry) => entry.visibility !== 'internal').map((entry) => entry.role)).toEqual([
        'user',
        'assistant',
      ]);
      const storedToolResult = detail.entries.find(
        (entry) => entry.type === 'tool_result' && entry.callId === 'call-1',
      );
      expect(storedToolResult).toMatchObject({ name: 'search_routes', ok: true });
      if (storedToolResult?.type === 'tool_result') {
        expect((storedToolResult.data as GraphChatResult | undefined)?.type).toBe('route-plan');
      }
    } finally {
      fixture.cleanup();
    }
  });

  it('abort 会停止进行中的模型调用并标记 aborted', async () => {
    const fixture = createGraphFixture();
    try {
      const llm: LlmClient & LlmChatClient = {
        completeJson: vi.fn(async () => ({})),
        chat: vi.fn(async (_messages, _tools, options) => {
          await new Promise<never>((_resolve, reject) => {
            const abort = () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            };
            if (options?.signal?.aborted) abort();
            else options?.signal?.addEventListener('abort', abort, { once: true });
          });
          return { content: '', toolCalls: [], finishReason: null };
        }),
      };
      const agent = new AgentService({
        config: configFor(fixture),
        feed: feedStub(),
        chat: chatFor(fixture),
        llm,
        log: () => {},
      });
      await agent.init();
      const session = await agent.createSession();
      const started = await agent.sendMessage(session.id, '帮我规划重庆');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(agent.isRunning(session.id)).toBe(true);
      expect(agent.abort(session.id)).toBe(true);
      const events = await waitForEnd(agent, session.id, started.runId);
      expect(events.find((event) => event.type === 'run_end')).toMatchObject({ status: 'aborted' });
      const detail = await agent.getSession(session.id);
      expect(detail.session.running).toBe(false);
      expect(agent.isRunning(session.id)).toBe(false);
    } finally {
      fixture.cleanup();
    }
  });

  it('会话运行中再次发送返回 CONFLICT；retry/continue 复用最后一条用户消息', async () => {
    const fixture = createGraphFixture();
    try {
      const llm: LlmClient & LlmChatClient = {
        completeJson: vi.fn(async () => ({})),
        chat: vi.fn(
          async (_messages, _tools, options) =>
            new Promise<never>((_resolve, reject) => {
              const onAbort = () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                reject(error);
              };
              if (options?.signal?.aborted) onAbort();
              else options?.signal?.addEventListener('abort', onAbort, { once: true });
            }),
        ),
      };
      const agent = new AgentService({
        config: configFor(fixture),
        feed: feedStub(),
        chat: chatFor(fixture),
        llm,
        log: () => {},
      });
      await agent.init();
      const session = await agent.createSession();
      const started = await agent.sendMessage(session.id, '第一条');
      await expect(agent.sendMessage(session.id, '第二条')).rejects.toMatchObject({ code: 'CONFLICT' });
      agent.abort(session.id);
      await waitForEnd(agent, session.id, started.runId);
      // 无模型基础模式验证 continue：先创建一个已有一轮问答的会话。
      const basic = new AgentService({
        config: configFor(fixture),
        feed: feedStub(),
        chat: chatFor(fixture),
        llm: null,
        log: () => {},
      });
      await basic.init();
      const basicSession = await basic.createSession();
      const basicStarted = await basic.sendMessage(basicSession.id, '重庆2天');
      await waitForEnd(basic, basicSession.id, basicStarted.runId);
      const continued = await basic.continueSession(basicSession.id);
      expect(continued.runId).toBeTruthy();
      await waitForEnd(basic, basicSession.id, continued.runId);
      const detail = await basic.getSession(basicSession.id);
      expect(detail.entries.filter((entry) => entry.type === 'message' && entry.visibility === 'chat')).toHaveLength(4);
      expect(detail.entries.some((entry) => entry.type === 'message' && entry.content === '继续')).toBe(true);
    } finally {
      fixture.cleanup();
    }
  });
});
