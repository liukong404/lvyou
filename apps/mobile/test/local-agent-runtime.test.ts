import { describe, expect, it, vi } from 'vitest';
import type { LlmChatClient, LlmChatMessage, LlmChatResult, LlmToolCall } from '../src/local-agent/llm';
import { LocalAgentRuntime } from '../src/local-agent/runtime';
import { LocalAgentSessionStore } from '../src/local-agent/sessions';
import { loadSkillRegistry } from '../src/local-agent/skills';
import { MemoryKeyValueStorage } from '../src/local-agent/storage';
import type { AgentTool } from '../src/local-agent/tools';

const modelConfig = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-runtime-test-key',
  model: 'deepseek-flash',
  timeoutMs: 120_000,
};

async function waitUntilIdle(runtime: LocalAgentRuntime, sessionId: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const page = await runtime.readEvents(sessionId, 0);
    if (!page.running) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('runtime did not become idle');
}

function createEchoTool(): AgentTool {
  return {
    name: 'echo',
    description: '回显参数',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
    execute: vi.fn(async (args) => ({
      ok: true,
      summary: `echo:${String(args.text)}`,
      data: { text: args.text },
    })),
  };
}

function toolCall(id: string): LlmToolCall {
  return {
    id,
    type: 'function',
    function: { name: 'echo', arguments: '{"text":"重庆"}' },
  };
}

function createRuntime(
  client: LlmChatClient,
  overrides: { tool?: AgentTool; model?: boolean } = {},
): LocalAgentRuntime {
  const store = new LocalAgentSessionStore(new MemoryKeyValueStorage());
  const tool = overrides.tool ?? createEchoTool();
  return new LocalAgentRuntime({
    store,
    skills: loadSkillRegistry(),
    tools: [tool],
    getModel: () =>
      overrides.model === false
        ? null
        : { client, config: modelConfig },
  });
}

describe('LocalAgentRuntime', () => {
  it('最多工具循环：调用工具、回放 reasoning_content、写回条目与事件', async () => {
    const messagesSeen: LlmChatMessage[][] = [];
    const toolDefsSeen: unknown[][] = [];
    const client: LlmChatClient = {
      chat: vi.fn(async (messages, tools = [], options = {}) => {
        messagesSeen.push(messages);
        toolDefsSeen.push(tools);
        if (messagesSeen.length === 1) {
          const result: LlmChatResult = {
            content: '',
            toolCalls: [toolCall('call-1')],
            finishReason: 'tool_calls',
            reasoningContent: '先查图库',
          };
          return result;
        }
        options.onText?.('最终答案');
        return { content: '最终答案', toolCalls: [], finishReason: 'stop' };
      }),
    };
    const runtime = createRuntime(client);
    await runtime.init();
    const session = await runtime.createSession();
    const handle = await runtime.sendMessage(session.id, '重庆怎么玩');
    expect(handle.sessionId).toBe(session.id);
    expect(handle.cursor).toBe(0);
    await waitUntilIdle(runtime, session.id);

    const page = await runtime.readEvents(session.id, 0);
    expect(page.events.map((event) => event.type)).toEqual([
      'run_start',
      'user_message',
      'tool_call',
      'tool_result',
      'assistant_delta',
      'assistant_message',
      'run_end',
    ]);
    expect(page.events.find((event) => event.type === 'tool_result')).toMatchObject({
      name: 'echo',
      ok: true,
      data: { text: '重庆' },
    });
    expect(toolDefsSeen[0]).toHaveLength(1);
    expect(messagesSeen[0]?.[0]?.role).toBe('system');
    expect(messagesSeen[0]?.[0]?.content).toContain('search_routes');
    expect(messagesSeen[1]?.some((message) => message.role === 'tool')).toBe(true);
    const replayed = messagesSeen[1]?.find((message) => message.role === 'assistant');
    expect(replayed?.reasoning_content).toBe('先查图库');

    const detail = await runtime.getSession(session.id);
    expect(detail.running).toBe(false);
    expect(
      detail.entries.find(
        (entry) => entry.type === 'message' && entry.role === 'assistant' && entry.visibility === 'chat',
      ),
    ).toMatchObject({ content: '最终答案', mode: 'model' });
    expect(detail.entries.filter((entry) => entry.type === 'tool_result')).toHaveLength(1);
  });

  it('停止后保留用户消息，继续会重新执行；重试会复用最后一条用户消息', async () => {
    let calls = 0;
    let allowFinal = false;
    let markEntered: (() => void) | null = null;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const client: LlmChatClient = {
      chat: vi.fn(async (_messages, _tools, options = {}) => {
        calls += 1;
        if (!allowFinal) {
          markEntered?.();
          return new Promise<LlmChatResult>((_resolve, reject) => {
            const abort = (): void => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            };
            if (options.signal?.aborted) abort();
            else options.signal?.addEventListener('abort', abort, { once: true });
          });
        }
        options.onText?.('继续后的答案');
        return { content: '继续后的答案', toolCalls: [], finishReason: 'stop' };
      }),
    };
    const runtime = createRuntime(client);
    await runtime.init();
    const session = await runtime.createSession();
    await runtime.sendMessage(session.id, '重庆怎么玩');
    await entered;
    expect(runtime.abort(session.id)).toBe(true);
    await waitUntilIdle(runtime, session.id);

    let detail = await runtime.getSession(session.id);
    expect(detail.entries[detail.entries.length - 1]).toMatchObject({
      type: 'run',
      status: 'aborted',
    });
    expect(detail.entries.filter((entry) => entry.type === 'message')).toHaveLength(1);

    allowFinal = true;
    const continued = await runtime.continueSession(session.id);
    expect(continued.runId).not.toBe(session.id);
    await waitUntilIdle(runtime, session.id);
    detail = await runtime.getSession(session.id);
    const chatMessages = detail.entries.filter((entry) => entry.type === 'message');
    expect(chatMessages).toHaveLength(2);
    expect(chatMessages[1]).toMatchObject({ role: 'assistant', content: '继续后的答案' });

    await runtime.retrySession(session.id);
    await waitUntilIdle(runtime, session.id);
    const afterRetry = await runtime.getSession(session.id);
    expect(
      afterRetry.entries.filter(
        (entry) => entry.type === 'message' && entry.role === 'user',
      ),
    ).toHaveLength(1);
    expect(calls).toBe(3);
  });

  it('fork 复制活动分支但保持独立', async () => {
    const client: LlmChatClient = {
      chat: vi.fn(async (_messages, _tools, options = {}) => {
        options.onText?.('路线答案');
        return { content: '路线答案', toolCalls: [], finishReason: 'stop' };
      }),
    };
    const runtime = createRuntime(client);
    await runtime.init();
    const session = await runtime.createSession('重庆');
    await runtime.sendMessage(session.id, '重庆两天');
    await waitUntilIdle(runtime, session.id);
    const fork = await runtime.forkSession(session.id);
    expect(fork.id).not.toBe(session.id);
    expect(fork.title).toBe('重庆 副本');
    const source = await runtime.getSession(session.id);
    const copy = await runtime.getSession(fork.id);
    expect(copy.entries.filter((entry) => entry.type === 'message')).toHaveLength(2);
    expect(copy.entries.filter((entry) => entry.type === 'message')[0]).toMatchObject({
      content: source.entries.filter((entry) => entry.type === 'message')[0]?.type === 'message'
        ? (source.entries.filter((entry) => entry.type === 'message')[0] as { content: string }).content
        : '',
    });
  });

  it('没有模型时只提示配置模型，不访问网络', async () => {
    const client: LlmChatClient = {
      chat: vi.fn(async () => {
        throw new Error('should not call model');
      }),
    };
    const runtime = createRuntime(client, { model: false });
    await runtime.init();
    const session = await runtime.createSession();
    await runtime.sendMessage(session.id, 'https://xhslink.com/a/abc');
    await waitUntilIdle(runtime, session.id);
    const detail = await runtime.getSession(session.id);
    const assistant = detail.entries.find(
      (entry) => entry.type === 'message' && entry.role === 'assistant',
    );
    expect(assistant).toMatchObject({ mode: 'basic' });
    expect((assistant as { content: string }).content).toContain('尚未配置模型');
    expect(detail.entries.some((entry) => entry.type === 'tool_result')).toBe(false);
    expect(client.chat).not.toHaveBeenCalled();
  });

  it('没有模型时问候语不触发路线规划', async () => {
    const client: LlmChatClient = {
      chat: vi.fn(async () => {
        throw new Error('should not call model');
      }),
    };
    const runtime = createRuntime(client, { model: false });
    await runtime.init();
    const session = await runtime.createSession();
    await runtime.sendMessage(session.id, '你好，');
    await waitUntilIdle(runtime, session.id);
    const detail = await runtime.getSession(session.id);
    expect(detail.entries.some((entry) => entry.type === 'tool_result')).toBe(false);
    const assistant = detail.entries.find(
      (entry) => entry.type === 'message' && entry.role === 'assistant',
    );
    expect(assistant).toMatchObject({ mode: 'basic' });
    expect((assistant as { content: string }).content).toContain('尚未配置模型');
    expect(client.chat).not.toHaveBeenCalled();
  });

  it('没有模型时明确的路线请求也只提示配置模型', async () => {
    const client: LlmChatClient = {
      chat: vi.fn(async () => {
        throw new Error('should not call model');
      }),
    };
    const runtime = createRuntime(client, { model: false });
    await runtime.init();
    const session = await runtime.createSession();
    await runtime.sendMessage(session.id, '重庆3天，想吃火锅');
    await waitUntilIdle(runtime, session.id);
    const detail = await runtime.getSession(session.id);
    expect(detail.entries.some((entry) => entry.type === 'tool_result')).toBe(false);
    const assistant = detail.entries.find(
      (entry) => entry.type === 'message' && entry.role === 'assistant',
    );
    expect((assistant as { content: string }).content).toContain('尚未配置模型');
    expect(client.chat).not.toHaveBeenCalled();
  });

  it('图片消息随历史保存并进入多模态上下文', async () => {
    const seen: LlmChatMessage[][] = [];
    const client: LlmChatClient = {
      chat: vi.fn(async (messages) => {
        seen.push(messages);
        return { content: '看到了', toolCalls: [], finishReason: 'stop' };
      }),
    };
    const runtime = createRuntime(client);
    await runtime.init();
    const session = await runtime.createSession();
    await runtime.sendMessage(session.id, '', [
      { dataUrl: 'data:image/jpeg;base64,AAAA' },
    ]);
    await waitUntilIdle(runtime, session.id);

    const detail = await runtime.getSession(session.id);
    const user = detail.entries.find(
      (entry) => entry.type === 'message' && entry.role === 'user',
    );
    expect(user).toMatchObject({
      content: '',
      images: [{ dataUrl: 'data:image/jpeg;base64,AAAA' }],
    });
    expect(seen[0]?.find((message) => message.role === 'user')?.images).toEqual([
      'data:image/jpeg;base64,AAAA',
    ]);
    expect(detail.session.title).toBe('图片对话');
  });

  it('拒绝空消息、非法图片与超过数量上限的图片', async () => {
    const client: LlmChatClient = {
      chat: vi.fn(async () => ({ content: 'ok', toolCalls: [], finishReason: 'stop' })),
    };
    const runtime = createRuntime(client);
    await runtime.init();
    const session = await runtime.createSession();
    await expect(runtime.sendMessage(session.id, '   ')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(
      runtime.sendMessage(session.id, '', [{ dataUrl: 'not-an-image' }]),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      runtime.sendMessage(
        session.id,
        '',
        Array.from({ length: 5 }, () => ({
          dataUrl: 'data:image/png;base64,AA',
        })),
      ),
    ).rejects.toMatchObject({ code: 'LIMIT' });
  });
});
