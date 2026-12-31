import { describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleClient } from '../src/llm.js';
import type { LlmChatMessage } from '../src/llm.js';
import type { GuideLlmConfig } from '../src/types.js';
import { GuideError } from '../src/errors.js';

const config: GuideLlmConfig = {
  baseUrl: 'https://model.example/v1',
  apiKey: 'sk-test-secret-key',
  model: 'vision-model',
  timeoutMs: 5000,
};

function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    ...init,
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const messages: LlmChatMessage[] = [{ role: 'user', content: '重庆两天怎么走？' }];

describe('OpenAiCompatibleClient.chat', () => {
  it('解析 SSE 文本增量，拼接完整内容并回调 onText', async () => {
    const deltas: string[] = [];
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"重庆"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"两天"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const client = new OpenAiCompatibleClient(config, fetchImpl as unknown as typeof fetch);
    const result = await client.chat(messages, [], { onText: (delta) => deltas.push(delta) });
    expect(result.content).toBe('重庆两天');
    expect(result.toolCalls).toEqual([]);
    expect(result.finishReason).toBe('stop');
    expect(deltas).toEqual(['重庆', '两天']);
  });

  it('跨 chunk 切分与 CRLF 行尾也能正确解析', async () => {
    const encoder = new TextEncoder();
    const raw =
      'data: {"choices":[{"delta":{"content":"解放碑"}}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{"content":"夜景"},"finish_reason":"stop"}]}\r\n\r\n' +
      'data: [DONE]\r\n\r\n';
    const bytes = encoder.encode(raw);
    const cut = Math.floor(bytes.length / 2);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    });
    const response = new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const client = new OpenAiCompatibleClient(config, (async () => response) as unknown as typeof fetch);
    const result = await client.chat(messages);
    expect(result.content).toBe('解放碑夜景');
    expect(result.finishReason).toBe('stop');
  });

  it('按 index 聚合流式工具调用（id 先到、name 分片、arguments 累加）', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"search","arguments":"{\\"city\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"_routes","arguments":"\\"重庆\\",\\"days\\":2}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const client = new OpenAiCompatibleClient(config, fetchImpl as unknown as typeof fetch);
    const result = await client.chat(messages, [
      {
        type: 'function',
        function: { name: 'search_routes', description: '搜索路线', parameters: { type: 'object' } },
      },
    ]);
    expect(result.content).toBe('');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toMatchObject({
      id: 'call_a',
      type: 'function',
      function: { name: 'search_routes', arguments: '{"city":"重庆","days":2}' },
    });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as {
      stream: boolean;
      tools: unknown[];
    };
    expect(body.stream).toBe(true);
    expect(body.tools).toHaveLength(1);
  });

  it('接受非 SSE 的 JSON 回退并归一化工具调用', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: '好的',
              tool_calls: [{ id: 'call_1', function: { name: 'list_cities', arguments: '' } }],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    );
    const client = new OpenAiCompatibleClient(config, fetchImpl as unknown as typeof fetch);
    const texts: string[] = [];
    const result = await client.chat(messages, [], { onText: (delta) => texts.push(delta) });
    expect(result.content).toBe('好的');
    expect(result.toolCalls[0]?.function).toEqual({ name: 'list_cities', arguments: '{}' });
    expect(texts).toEqual(['好的']);
  });

  it('无 content-type 但按 SSE 返回的兼容服务也能解析', async () => {
    const text =
      'data: {"choices":[{"delta":{"content":"火锅"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const response = new Response(text, { status: 200, headers: { 'content-type': 'text/plain' } });
    const client = new OpenAiCompatibleClient(config, (async () => response) as unknown as typeof fetch);
    const result = await client.chat(messages);
    expect(result.content).toBe('火锅');
  });

  it('401 认证失败返回 LLM_NOT_CONFIGURED，500 错误脱敏且可重试', async () => {
    const authClient = new OpenAiCompatibleClient(
      config,
      (async () =>
        jsonResponse({ error: { message: `bad key ${config.apiKey}` } }, 401)) as unknown as typeof fetch,
    );
    await expect(authClient.chat(messages)).rejects.toMatchObject({ code: 'LLM_NOT_CONFIGURED' });

    const upstreamClient = new OpenAiCompatibleClient(
      config,
      (async () =>
        jsonResponse({ error: { message: `upstream says ${config.apiKey}` } }, 503)) as unknown as typeof fetch,
    );
    const rejected = await upstreamClient.chat(messages).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(GuideError);
    const error = rejected as GuideError;
    expect(error.code).toBe('UPSTREAM');
    expect(error.retryable).toBe(true);
    expect(error.message).toContain('HTTP 503');
    expect(error.message).not.toContain(config.apiKey);
    expect(error.message).toContain('[redacted]');
  });

  it('空的 SSE 流报 LLM_OUTPUT_INVALID', async () => {
    const client = new OpenAiCompatibleClient(
      config,
      (async () => sseResponse(['data: [DONE]\n\n'])) as unknown as typeof fetch,
    );
    await expect(client.chat(messages)).rejects.toMatchObject({ code: 'LLM_OUTPUT_INVALID' });
  });

  it('累计 reasoning_content，并在下一轮按原样回传', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"先查路线","content":""}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"再回答"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好的"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const client = new OpenAiCompatibleClient(config, fetchImpl as unknown as typeof fetch);
    const texts: string[] = [];
    const result = await client.chat(messages, [], { onText: (delta) => texts.push(delta) });
    expect(result.content).toBe('好的');
    expect(result.reasoningContent).toBe('先查路线再回答');
    expect(texts).toEqual(['好的']);

    const secondFetch = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: '完成' }, finish_reason: 'stop' }] }),
    );
    const secondClient = new OpenAiCompatibleClient(config, secondFetch as unknown as typeof fetch);
    await secondClient.chat([
      { role: 'user', content: 'q' },
      { role: 'assistant', content: '', reasoning_content: '先查路线再回答' },
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
    ]);
    const sent = JSON.parse((secondFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as {
      messages: Array<Record<string, unknown>>;
    };
    expect(sent.messages[1]).toMatchObject({ role: 'assistant', reasoning_content: '先查路线再回答' });
    expect(sent.messages[2]).not.toHaveProperty('reasoning_content');
  });

  it('调用方 abort 时透传中止错误而不包装为 NETWORK', async () => {
    const controller = new AbortController();
    controller.abort();
    const abortError = new Error('aborted by caller');
    abortError.name = 'AbortError';
    const fetchImpl = vi.fn(async () => {
      throw abortError;
    });
    const client = new OpenAiCompatibleClient(config, fetchImpl as unknown as typeof fetch);
    await expect(client.chat(messages, [], { signal: controller.signal })).rejects.toBe(abortError);
  });
});
