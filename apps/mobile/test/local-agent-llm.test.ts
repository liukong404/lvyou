import { describe, expect, it, vi } from 'vitest';
import { LocalOpenAiClient, needsReasoningReplay } from '../src/local-agent/llm';
import type {
  LlmChatMessage,
  LlmHttpRequest,
  LlmHttpResponse,
  LlmTransport,
} from '../src/local-agent/llm';

const config = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-deepseek-test-key',
  model: 'deepseek-flash',
  timeoutMs: 120_000,
};

function transportReturning(payload: unknown, statusCode = 200): LlmTransport & {
  requests: LlmHttpRequest[];
} {
  const requests: LlmHttpRequest[] = [];
  return {
    requests,
    async request(request: LlmHttpRequest): Promise<LlmHttpResponse> {
      requests.push(request);
      return { statusCode, data: payload };
    },
  };
}

describe('LocalOpenAiClient', () => {
  it('直连 chat/completions，回放 reasoning_content 并解析工具调用', async () => {
    const transport = transportReturning({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            content: '先查路线',
            reasoning_content: '需要调用路线工具',
            tool_calls: [
              {
                id: 'call-1',
                type: 'function',
                function: { name: 'search_routes', arguments: '{"query":"重庆"}' },
              },
            ],
          },
        },
      ],
    });
    const messages: LlmChatMessage[] = [
      { role: 'system', content: '系统提示' },
      { role: 'user', content: '重庆怎么玩' },
      {
        role: 'assistant',
        content: '',
        reasoning_content: '上一轮思考',
        tool_calls: [
          {
            id: 'call-0',
            type: 'function',
            function: { name: 'list_cities', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call-0', content: '重庆（17 条路线）' },
    ];
    const onText = vi.fn();
    const client = new LocalOpenAiClient(config, transport);
    const result = await client.chat(
      messages,
      [
        {
          type: 'function',
          function: {
            name: 'search_routes',
            description: '规划路线',
            parameters: { type: 'object', properties: {} },
          },
        },
      ],
      { onText },
    );

    expect(transport.requests[0]?.url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(transport.requests[0]?.headers.Authorization).toBe('Bearer sk-deepseek-test-key');
    expect(transport.requests[0]?.body).toMatchObject({
      model: 'deepseek-flash',
      stream: false,
      tool_choice: 'auto',
      messages: [
        { role: 'system', content: '系统提示' },
        { role: 'user', content: '重庆怎么玩' },
        { role: 'assistant', reasoning_content: '上一轮思考' },
        { role: 'tool', tool_call_id: 'call-0', content: '重庆（17 条路线）' },
      ],
    });
    expect(result.content).toBe('先查路线');
    expect(result.reasoningContent).toBe('需要调用路线工具');
    expect(result.toolCalls[0]).toMatchObject({
      id: 'call-1',
      function: { name: 'search_routes', arguments: '{"query":"重庆"}' },
    });
    expect(onText).toHaveBeenCalledWith('先查路线');
  });

  it('认证失败给出可读错误，且错误Detail 不会泄露 Key', async () => {
    const client = new LocalOpenAiClient(
      config,
      transportReturning({ error: { message: 'bad key sk-deepseek-test-key' } }, 401),
    );
    await expect(client.chat([{ role: 'user', content: '你好' }])).rejects.toMatchObject({
      code: 'LLM_NOT_CONFIGURED',
      message: '模型服务认证失败，请在模型设置中检查 API Key。',
    });

    const upstream = new LocalOpenAiClient(
      config,
      transportReturning({ error: { message: 'rejected sk-deepseek-test-key' } }, 500),
    );
    try {
      await upstream.chat([{ role: 'user', content: '你好' }]);
      throw new Error('should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('HTTP 500');
      expect((error as Error).message).not.toContain('sk-deepseek-test-key');
    }
  });

  it('把用户图片编码为 OpenAI 多模态 content 数组', async () => {
    const transport = transportReturning({
      choices: [{ finish_reason: 'stop', message: { content: '看到了' } }],
    });
    const client = new LocalOpenAiClient(config, transport);
    await client.chat([
      {
        role: 'user',
        content: '',
        images: ['data:image/jpeg;base64,AAAA'],
      },
    ]);
    const messages = transport.requests[0]?.body.messages as Array<{
      role: string;
      content: unknown;
    }>;
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ]);

    await client.chat([
      {
        role: 'user',
        content: '看看这张图',
        images: ['data:image/png;base64,BBBB'],
      },
    ]);
    const withText = transport.requests[1]?.body.messages as Array<{
      role: string;
      content: unknown;
    }>;
    expect(withText[0]?.content).toEqual([
      { type: 'text', text: '看看这张图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,BBBB' } },
    ]);
  });

  it('兼容返回 SSE 文本的 OpenAI-compatible 服务', async () => {
    const transport = transportReturning(
      [
        'data: {"choices":[{"delta":{"content":"你"},"finish_reason":null}]}',
        '',
        'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}',
        '',
        'data: [DONE]',
      ].join('\n'),
    );
    const client = new LocalOpenAiClient(config, transport);
    const result = await client.chat([{ role: 'user', content: '打个招呼' }]);
    expect(result.content).toBe('你好');
    expect(result.finishReason).toBe('stop');
  });

  it('取消请求时抛出 AbortError', async () => {
    const transport: LlmTransport = {
      request(request) {
        return new Promise((_resolve, reject) => {
          request.signal?.addEventListener(
            'abort',
            () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            },
            { once: true },
          );
        });
      },
    };
    const client = new LocalOpenAiClient(config, transport);
    const controller = new AbortController();
    const pending = client.chat([{ role: 'user', content: '慢一点' }], [], {
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('needsReasoningReplay', () => {
  it('DeepSeek/MiMo/Kimi 与对应官方域名需要回放', () => {
    expect(needsReasoningReplay(config)).toBe(true);
    expect(
      needsReasoningReplay({ ...config, provider: 'custom', baseUrl: 'https://api.moonshot.cn/v1' }),
    ).toBe(true);
    expect(
      needsReasoningReplay({ ...config, provider: 'custom', baseUrl: 'https://example.com/v1' }),
    ).toBe(false);
  });
});
