import { isAbortError, LocalAgentError, redactSecrets } from './errors';
import type { LocalLlmConfig } from './model-config';
import type { AbortSignalLike } from './abort';

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface LlmToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** 用户消息携带的图片（data URL）；发送时转为 OpenAI 多模态 content 数组。 */
  images?: string[];
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  /** DeepSeek/MiMo/Kimi 等思考型模型要求多轮回传的思考内容。 */
  reasoning_content?: string;
}

export interface LlmChatOptions {
  signal?: AbortSignalLike;
  onText?: (delta: string) => void;
}

export interface LlmChatResult {
  content: string;
  toolCalls: LlmToolCall[];
  finishReason: string | null;
  reasoningContent?: string;
}

export interface LlmChatClient {
  chat(
    messages: LlmChatMessage[],
    tools?: LlmToolDefinition[],
    options?: LlmChatOptions,
  ): Promise<LlmChatResult>;
}

export interface LlmHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignalLike;
}

export interface LlmHttpResponse {
  statusCode: number;
  data: unknown;
}

export interface LlmTransport {
  request(request: LlmHttpRequest): Promise<LlmHttpResponse>;
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

/** App 端通过 uni.request 直连 OpenAI-compatible 接口，不经过网关。 */
export class UniRequestTransport implements LlmTransport {
  request(request: LlmHttpRequest): Promise<LlmHttpResponse> {
    return new Promise((resolve, reject) => {
      if (request.signal?.aborted) {
        reject(abortError());
        return;
      }
      let settled = false;
      let task: UniNamespace.RequestTask | null = null;
      const cleanup = (): void => {
        request.signal?.removeEventListener('abort', onAbort);
      };
      const finish = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onAbort = (): void => {
        try {
          task?.abort();
        } catch {
          // 请求已经结束时 abort 可能抛错，忽略即可。
        }
        finish(() => reject(abortError()));
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        task = uni.request({
          url: request.url,
          method: 'POST',
          header: request.headers,
          data: request.body as unknown as AnyObject,
          timeout: request.timeoutMs,
          dataType: 'json',
          success: (response) => {
            finish(() =>
              resolve({
                statusCode: response.statusCode,
                data: response.data,
              }),
            );
          },
          fail: (failure) => {
            if (request.signal?.aborted) {
              finish(() => reject(abortError()));
              return;
            }
            const detail =
              typeof failure?.errMsg === 'string' && failure.errMsg
                ? `：${failure.errMsg.slice(0, 160)}`
                : '';
            finish(() =>
              reject(
                new LocalAgentError(
                  'NETWORK',
                  `模型服务连接失败或超时${detail}`,
                  { retryable: true },
                ),
              ),
            );
          },
        });
        if (request.signal?.aborted) onAbort();
      } catch {
        finish(() =>
          reject(new LocalAgentError('NETWORK', '模型服务连接失败或超时', { retryable: true })),
        );
      }
    });
  }
}

/**
 * 这些官方端点的思考型模型要求回放 assistant 消息时带 reasoning_content 字段
 * （没有思考内容时传空字符串）。参考 Pi/cc-switch 的 compat 判定。
 */
export function needsReasoningReplay(config: LocalLlmConfig | null | undefined): boolean {
  if (!config) return false;
  if (['deepseek', 'mimo', 'mimo-token', 'kimi'].includes(config.provider)) return true;
  try {
    const host = new URL(config.baseUrl).hostname.toLowerCase();
    return [
      'api.deepseek.com',
      'api.xiaomimimo.com',
      'token-plan-cn.xiaomimimo.com',
      'api.moonshot.cn',
      'api.moonshot.ai',
      'api.kimi.com',
    ].some((item) => host === item || host.endsWith(`.${item}`));
  } catch {
    return false;
  }
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((part) => {
      if (typeof part === 'string') return part;
      if (typeof part === 'object' && part !== null && 'text' in part) {
        const text = (part as { text?: unknown }).text;
        return typeof text === 'string' ? text : '';
      }
      return '';
    })
    .join('');
}

function generatedCallId(index: number): string {
  return `call_${index}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeToolCalls(value: unknown): LlmToolCall[] {
  if (!Array.isArray(value)) return [];
  const calls: LlmToolCall[] = [];
  value.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) return;
    const raw = item as {
      id?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    const name = typeof raw.function?.name === 'string' ? raw.function.name : '';
    if (!name) return;
    const rawArguments = raw.function?.arguments;
    const args =
      typeof rawArguments === 'string'
        ? rawArguments
        : rawArguments && typeof rawArguments === 'object'
          ? JSON.stringify(rawArguments)
          : '{}';
    calls.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : generatedCallId(index),
      type: 'function',
      function: { name, arguments: args || '{}' },
    });
  });
  return calls;
}

interface ChatPayload {
  choices?: Array<{
    message?: {
      content?: unknown;
      tool_calls?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
      reasoning_text?: unknown;
    };
    finish_reason?: unknown;
  }>;
  error?: { message?: unknown };
}

function parseJsonText(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // 少数兼容服务不返回 application/json，却仍按 SSE 输出；这里拼接 data 行。
    if (!trimmed.includes('data:')) return null;
  }
  let content = '';
  let reasoning = '';
  let finishReason: string | null = null;
  const callSlots = new Map<number, LlmToolCall>();
  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    let chunk: {
      choices?: Array<{
        delta?: {
          content?: unknown;
          reasoning_content?: unknown;
          reasoning?: unknown;
          reasoning_text?: unknown;
          tool_calls?: Array<{
            index?: unknown;
            id?: unknown;
            function?: { name?: unknown; arguments?: unknown };
          }>;
        };
        finish_reason?: unknown;
      }>;
      error?: { message?: unknown };
    };
    try {
      chunk = JSON.parse(data) as typeof chunk;
    } catch {
      continue;
    }
    if (typeof chunk.error?.message === 'string') {
      throw new LocalAgentError('UPSTREAM', '模型服务返回错误');
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    const reasoningDelta =
      nonEmptyString(delta.reasoning_content) ??
      nonEmptyString(delta.reasoning) ??
      nonEmptyString(delta.reasoning_text);
    if (reasoningDelta) reasoning += reasoningDelta;
    if (typeof delta.content === 'string') content += delta.content;
    if (Array.isArray(delta.tool_calls)) {
      for (const item of delta.tool_calls) {
        const index = typeof item.index === 'number' ? item.index : 0;
        const slot = callSlots.get(index) ?? {
          id: '',
          type: 'function' as const,
          function: { name: '', arguments: '' },
        };
        if (typeof item.id === 'string' && item.id) slot.id = item.id;
        if (typeof item.function?.name === 'string') slot.function.name += item.function.name;
        if (typeof item.function?.arguments === 'string') {
          slot.function.arguments += item.function.arguments;
        }
        callSlots.set(index, slot);
      }
    }
    if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
  }
  return {
    choices: [
      {
        message: {
          content,
          reasoning_content: reasoning,
          tool_calls: [...callSlots.entries()]
            .sort(([a], [b]) => a - b)
            .map(([index, call]) => ({
              ...call,
              id: call.id || generatedCallId(index),
              function: {
                ...call.function,
                arguments: call.function.arguments || '{}',
              },
            })),
        },
        finish_reason: finishReason,
      },
    ],
  } satisfies ChatPayload;
}

function parsePayload(data: unknown): ChatPayload | null {
  if (typeof data === 'string') {
    return parseJsonText(data) as ChatPayload | null;
  }
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    return data as ChatPayload;
  }
  return null;
}

function errorDetail(payload: ChatPayload | null, apiKey: string): string {
  const raw = payload?.error?.message;
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return redactSecrets(raw.trim(), [apiKey]).slice(0, 300);
}

/** OpenAI-compatible Chat Completions 客户端，支持工具调用与 reasoning_content 回放。 */
export class LocalOpenAiClient implements LlmChatClient {
  constructor(
    private readonly config: LocalLlmConfig,
    private readonly transport: LlmTransport = new UniRequestTransport(),
  ) {}

  async chat(
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[] = [],
    options: LlmChatOptions = {},
  ): Promise<LlmChatResult> {
    if (options.signal?.aborted) throw abortError();
    let response: LlmHttpResponse;
    try {
      response = await this.transport.request({
        url: `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: {
          model: this.config.model,
          messages: messages.map((message) => ({
            role: message.role,
            content:
              message.role === 'user' && message.images && message.images.length > 0
                ? [
                    ...(message.content
                      ? [{ type: 'text', text: message.content }]
                      : []),
                    ...message.images.map((url) => ({
                      type: 'image_url',
                      image_url: { url },
                    })),
                  ]
                : message.content,
            ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
            ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
            ...(message.reasoning_content !== undefined
              ? { reasoning_content: message.reasoning_content }
              : {}),
          })),
          temperature: 0.3,
          stream: false,
          ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
        },
        timeoutMs: this.config.timeoutMs,
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if (isAbortError(error, options.signal)) throw error;
      if (error instanceof LocalAgentError) {
        throw new LocalAgentError(error.code, error.message, { retryable: error.retryable });
      }
      throw new LocalAgentError('NETWORK', '模型服务连接失败或超时', { retryable: true });
    }
    if (options.signal?.aborted) throw abortError();
    const payload = parsePayload(response.data);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      const detail = errorDetail(payload, this.config.apiKey);
      if (response.statusCode === 401 || response.statusCode === 403) {
        throw new LocalAgentError(
          'LLM_NOT_CONFIGURED',
          '模型服务认证失败，请在模型设置中检查 API Key。',
        );
      }
      throw new LocalAgentError(
        'UPSTREAM',
        `模型服务返回 HTTP ${response.statusCode}${detail ? `：${detail}` : ''}`,
        { retryable: response.statusCode === 429 || response.statusCode >= 500 },
      );
    }
    if (!payload) {
      throw new LocalAgentError('LLM_OUTPUT_INVALID', '模型返回内容无法解析');
    }
    if (typeof payload.error?.message === 'string') {
      throw new LocalAgentError(
        'UPSTREAM',
        `模型服务返回错误：${redactSecrets(payload.error.message, [this.config.apiKey]).slice(0, 300)}`,
      );
    }
    const choice = payload.choices?.[0];
    const message = choice?.message;
    const content = contentText(message?.content);
    const toolCalls = normalizeToolCalls(message?.tool_calls);
    const reasoningContent =
      nonEmptyString(message?.reasoning_content) ??
      nonEmptyString(message?.reasoning) ??
      nonEmptyString(message?.reasoning_text) ??
      '';
    if (!content.trim() && toolCalls.length === 0) {
      throw new LocalAgentError('LLM_OUTPUT_INVALID', '模型返回内容为空');
    }
    if (content && options.onText) options.onText(content);
    const finishReason = choice?.finish_reason;
    return {
      content,
      toolCalls,
      finishReason: typeof finishReason === 'string' ? finishReason : null,
      ...(reasoningContent ? { reasoningContent } : {}),
    };
  }
}
