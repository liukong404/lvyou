import {
  isAbortError,
  isLocalAgentError,
  LocalAgentError,
  publicAgentError,
  redactSecrets,
} from './errors';
import { LocalAbortController } from './abort';
import type { AbortSignalLike } from './abort';
import { needsReasoningReplay } from './llm';
import type {
  LlmChatClient,
  LlmChatMessage,
  LlmToolCall,
} from './llm';
import type { LocalLlmConfig } from './model-config';
import { localRandomId } from './sessions';
import type {
  AgentEntry,
  AgentEvent,
  AgentEventInput,
  AgentImageAttachment,
  AgentMessageEntry,
  AgentSessionDetail,
  AgentSessionMeta,
  AgentSummaryEntry,
} from './sessions';
import { LocalAgentSessionStore } from './sessions';
import type { SkillRegistry } from './skills';
import { toLlmToolDefinitions } from './tools';
import type { AgentTool, AgentToolResult } from './tools';

export interface LocalAgentModel {
  client: LlmChatClient;
  config: LocalLlmConfig;
}

export interface LocalAgentRuntimeDeps {
  store: LocalAgentSessionStore;
  skills: SkillRegistry;
  tools: AgentTool[];
  getModel: () => LocalAgentModel | null;
  now?: () => number;
  log?: (line: string) => void;
}

export interface AgentRunStart {
  runId: string;
  sessionId: string;
  cursor: number;
  userEntry: AgentMessageEntry;
}

export type AgentSessionView = AgentSessionDetail & { running: boolean };

interface RunState {
  runId: string;
  controller: LocalAbortController;
  done: Promise<void>;
}

const MAX_TOOL_STEPS = 6;
const TOOL_CONTENT_LIMIT = 4000;
const MAX_USER_IMAGES = 4;
const MAX_IMAGE_DATA_URL = 3_000_000;

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function messageText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeImages(input: unknown): AgentImageAttachment[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new LocalAgentError('BAD_REQUEST', '图片参数格式不正确');
  }
  if (input.length > MAX_USER_IMAGES) {
    throw new LocalAgentError('LIMIT', '一条消息最多上传 4 张图片');
  }
  return input.map((item) => {
    const dataUrl =
      typeof item === 'object' && item !== null && 'dataUrl' in item
        ? (item as { dataUrl?: unknown }).dataUrl
        : undefined;
    if (
      typeof dataUrl !== 'string' ||
      !dataUrl.startsWith('data:image/') ||
      !dataUrl.includes(';base64,')
    ) {
      throw new LocalAgentError('BAD_REQUEST', '图片格式不正确');
    }
    if (dataUrl.length > MAX_IMAGE_DATA_URL) {
      throw new LocalAgentError('LIMIT', '单张图片过大，请选择更小的图片');
    }
    return { dataUrl };
  });
}

function sessionNotFound(): LocalAgentError {
  return new LocalAgentError('NOT_FOUND', '会话不存在或已删除');
}

/**
 * 本地旅行 Agent 运行时：会话树 + 最多 6 步工具循环 + 事件日志 + 中断/继续/重试/分叉。
 * 设计参考网关 `tools/xhs-guide/src/agent-runtime.ts` 与 Pi，不依赖 Node 或网关。
 */
export class LocalAgentRuntime {
  private readonly store: LocalAgentSessionStore;
  private readonly running = new Map<string, RunState>();
  private readonly finishing = new Map<string, string>();
  private readonly log: (line: string) => void;

  constructor(private readonly deps: LocalAgentRuntimeDeps) {
    this.store = deps.store;
    this.log = deps.log ?? ((line: string) => console.warn(line));
  }

  private logError(runId: string, message: string): void {
    const config = this.deps.getModel()?.config;
    this.log(
      `[local-agent] run ${runId}: ${redactSecrets(message, [config?.apiKey ?? ''])}`,
    );
  }

  async init(): Promise<void> {
    await this.store.recoverInterrupted();
  }

  async listSessions(): Promise<AgentSessionMeta[]> {
    return this.store.list();
  }

  async createSession(title?: string): Promise<AgentSessionMeta> {
    return this.store.create(title);
  }

  async getSession(id: string): Promise<AgentSessionView> {
    try {
      const detail = await this.store.get(id);
      return { ...detail, running: this.running.has(id) || detail.session.running };
    } catch {
      throw sessionNotFound();
    }
  }

  async renameSession(id: string, title: string): Promise<AgentSessionMeta> {
    const clean = messageText(title);
    if (!clean) throw new LocalAgentError('BAD_REQUEST', '会话标题不能为空');
    if (clean.length > 80) throw new LocalAgentError('LIMIT', '会话标题过长');
    try {
      return await this.store.renameSession(id, clean);
    } catch (error) {
      if (isLocalAgentError(error)) throw error;
      throw sessionNotFound();
    }
  }

  async deleteSession(id: string): Promise<void> {
    const state = this.running.get(id);
    if (state) {
      state.controller.abort();
      await state.done;
    }
    try {
      await this.store.remove(id);
    } catch {
      throw sessionNotFound();
    }
  }

  async forkSession(id: string): Promise<AgentSessionMeta> {
    try {
      return await this.store.fork(id);
    } catch {
      throw sessionNotFound();
    }
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  async readEvents(
    id: string,
    afterSeq: number,
  ): Promise<{ events: AgentEvent[]; running: boolean; cursor: number }> {
    try {
      const events = await this.store.readEvents(id, Math.max(0, Math.floor(afterSeq)));
      const cursor =
        events.length > 0
          ? events[events.length - 1]!.seq
          : Math.max(0, Math.floor(afterSeq));
      return { events, running: this.isRunning(id) || this.finishing.has(id), cursor };
    } catch {
      throw sessionNotFound();
    }
  }

  async sendMessage(
    id: string,
    text: string,
    images?: AgentImageAttachment[],
  ): Promise<AgentRunStart> {
    const message = messageText(text);
    const attachments = normalizeImages(images);
    if (!message && attachments.length === 0) {
      throw new LocalAgentError('BAD_REQUEST', '请输入消息或选择图片');
    }
    if (message.length > 8000) {
      throw new LocalAgentError('LIMIT', '消息过长，请分段发送');
    }
    let meta: AgentSessionMeta;
    try {
      meta = await this.store.getMeta(id);
    } catch {
      throw sessionNotFound();
    }
    if (this.running.has(id) || meta.running) {
      throw new LocalAgentError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    const userEntry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'user',
      content: message,
      ...(attachments.length > 0 ? { images: attachments } : {}),
      visibility: 'chat',
    })) as AgentMessageEntry;
    return this.startRun(id, userEntry);
  }

  async continueSession(id: string): Promise<AgentRunStart> {
    let detail: AgentSessionDetail;
    try {
      detail = await this.store.get(id);
    } catch {
      throw sessionNotFound();
    }
    if (this.running.has(id) || detail.session.running) {
      throw new LocalAgentError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    const branch = await this.store.activeBranch(id);
    const lastChat = [...branch]
      .reverse()
      .find(
        (entry): entry is AgentMessageEntry =>
          entry.type === 'message' && entry.visibility !== 'internal',
      );
    if (!lastChat) {
      throw new LocalAgentError('BAD_REQUEST', '当前会话还没有可继续的内容');
    }
    if (lastChat.role === 'user') {
      return this.startRun(id, lastChat);
    }
    const userEntry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'user',
      content: '继续',
      visibility: 'chat',
    })) as AgentMessageEntry;
    return this.startRun(id, userEntry);
  }

  async retrySession(id: string): Promise<AgentRunStart> {
    const branch = await this.store.activeBranch(id).catch(() => {
      throw sessionNotFound();
    });
    if (this.running.has(id)) {
      throw new LocalAgentError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    const lastUser = [...branch]
      .reverse()
      .find(
        (entry): entry is AgentMessageEntry =>
          entry.type === 'message' &&
          entry.role === 'user' &&
          entry.visibility !== 'internal',
      );
    if (!lastUser) {
      throw new LocalAgentError('BAD_REQUEST', '当前会话还没有可重试的消息');
    }
    return this.startRun(id, lastUser);
  }

  abort(id: string): boolean {
    const state = this.running.get(id);
    if (!state) return false;
    state.controller.abort();
    return true;
  }

  private async startRun(id: string, userEntry: AgentMessageEntry): Promise<AgentRunStart> {
    const cursor = await this.store.latestEventSeq(id);
    const runId = localRandomId();
    const controller = new LocalAbortController();
    const state: RunState = { runId, controller, done: Promise.resolve() };
    this.running.set(id, state);
    try {
      await this.store.setRunning(id, true, runId);
    } catch (error) {
      this.running.delete(id);
      throw error;
    }
    state.done = this.run(id, runId, controller, userEntry).catch((error) => {
      this.logError(
        runId,
        `未处理异常：${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return { runId, sessionId: id, cursor, userEntry };
  }

  private async run(
    id: string,
    runId: string,
    controller: LocalAbortController,
    userEntry: AgentMessageEntry,
  ): Promise<void> {
    const signal = controller.signal;
    let eventChain: Promise<unknown> = Promise.resolve();
    const emit = (event: AgentEventInput): Promise<unknown> => {
      const next = eventChain.then(() => this.store.appendEvent(id, { ...event, runId }));
      eventChain = next.catch(() => undefined);
      return next;
    };
    let status: 'done' | 'aborted' | 'failed' = 'done';
    let errorPayload: { code: string; message: string; retryable: boolean } | null = null;
    try {
      await emit({ type: 'run_start' });
      await emit({ type: 'user_message', entryId: userEntry.id, text: userEntry.content });
      const model = this.deps.getModel();
      if (!model) {
        await this.runBasic(id, runId, userEntry, signal, emit);
      } else {
        await this.runModel(id, runId, model, signal, emit);
      }
      if (signal.aborted) status = 'aborted';
    } catch (error) {
      if (isAbortError(error, signal)) {
        status = 'aborted';
      } else {
        status = 'failed';
        const localError = isLocalAgentError(error)
          ? error
          : new LocalAgentError('UPSTREAM', '助手处理失败，请稍后重试', { retryable: true });
        errorPayload = publicAgentError(localError);
        this.logError(runId, localError.message);
      }
    }
    await eventChain.catch(() => undefined);
    try {
      await this.store.appendEntry(id, {
        type: 'run',
        runId,
        status,
        ...(errorPayload ? { error: errorPayload } : {}),
      });
      await this.store.setRunning(id, false, null);
    } catch (error) {
      this.logError(
        runId,
        `运行状态写入失败：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      const active = this.running.get(id);
      if (active?.runId === runId) {
        this.running.delete(id);
        this.finishing.set(id, runId);
      }
      try {
        await emit({ type: 'run_end', status, ...(errorPayload ? { error: errorPayload } : {}) });
      } finally {
        if (this.finishing.get(id) === runId) this.finishing.delete(id);
      }
    }
  }

  private async runBasic(
    id: string,
    runId: string,
    _userEntry: AgentMessageEntry,
    signal: AbortSignalLike,
    emit: (event: AgentEventInput) => Promise<unknown>,
  ): Promise<void> {
    if (signal.aborted) throw abortError();
    const answer = '尚未配置模型，请先在模型设置中配置模型。';
    if (signal.aborted) throw abortError();
    const entry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'assistant',
      content: answer,
      mode: 'basic',
      visibility: 'chat',
      runId,
    })) as AgentMessageEntry;
    await emit({
      type: 'assistant_message',
      entryId: entry.id,
      text: answer,
      mode: 'basic',
    });
  }

  private systemPrompt(): string {
    const now = new Date(this.deps.now?.() ?? Date.now());
    const hasXhsTools = this.deps.tools.some(
      (tool) => tool.name === 'search_xhs' || tool.name === 'read_xhs_note',
    );
    const hasFeedTool = this.deps.tools.some((tool) => tool.name === 'feed_xhs_note');
    const skills = this.deps.skills
      .list()
      .map(
        (skill) =>
          `- ${skill.name}：${skill.description}${skill.when ? `（适用：${skill.when}）` : ''}`,
      )
      .join('\n');
    return [
      '你是 lvyou（旅行搜索引擎 + 攻略图库）里的旅行助手，服务中文用户。',
      `今天的日期是 ${now.toISOString().slice(0, 10)}。`,
      '规则：',
      '1. 路线、景点、美食、时间、交通、来源等事实只能来自工具结果或用户在本对话里明确提供的信息；没有就如实说没有，不要编造。',
      '2. 需要路线方案时调用 search_routes（query 写清城市、天数、住宿、偏好）；需要地点资料调用 search_graph；需要完整路线调用 get_route；不确定图库覆盖哪些城市时先调用 list_cities。',
      hasXhsTools
        ? `3. 用户想找小红书上的最新/热门攻略时调用 search_xhs；需要某篇笔记正文时调用 read_xhs_note。用户消息里直接有小红书笔记链接、xhslink.com 短链、分享文案，或要求投喂/入库时，必须直接调用 feed_xhs_note，一次只处理这一篇；不要先用标题搜索其他笔记。短链由工具在本机解析并保留 xsec_token；只有工具结果显示写入成功才能说已入库。未登录时工具会返回 loginRequired，应提示用户到「我的」登录小红书；返回 riskControl 时说明需要人工验证，可让用户点开验证页面处理后重试，不能编造内容。${hasFeedTool ? '' : '当前还不能投喂入库。'}`
        : '3. 不要声称已经搜索、读取或投喂小红书；当前工具不包含小红书能力。',
      '4. 技能是按需加载的说明文档：先看下面的技能列表，需要时调用 load_skill 读取全文再照做。',
      '5. 最终回答用简洁中文：先给结论/方案，再给必要理由、冲突说明与来源。可以使用简单 Markdown（列表、加粗、链接），不要使用表格、HTML 或任何 emoji，不要输出模型配置、密钥、Token、Cookie 等敏感信息。',
      '可用技能：',
      skills || '（暂无）',
    ].join('\n');
  }

  private buildMessages(branch: readonly AgentEntry[], replayReasoning: boolean): LlmChatMessage[] {
    let start = 0;
    let summaryText = '';
    for (let index = branch.length - 1; index >= 0; index -= 1) {
      const entry = branch[index];
      if (entry?.type === 'summary') {
        start = index;
        summaryText = (entry as AgentSummaryEntry).text;
        break;
      }
    }
    const messages: LlmChatMessage[] = [{ role: 'system', content: this.systemPrompt() }];
    if (summaryText) {
      messages.push({ role: 'system', content: `以下是更早对话的摘要：\n${summaryText}` });
    }
    for (const entry of branch.slice(start === 0 ? 0 : start + 1)) {
      if (entry.type === 'message') {
        if (entry.role === 'user') {
          messages.push({
            role: 'user',
            content: entry.content,
            ...(entry.images && entry.images.length > 0
              ? { images: entry.images.map((image) => image.dataUrl) }
              : {}),
          });
        } else if (entry.content.trim() || (entry.toolCalls && entry.toolCalls.length > 0)) {
          messages.push({
            role: 'assistant',
            content: entry.content,
            ...(entry.toolCalls && entry.toolCalls.length > 0
              ? { tool_calls: entry.toolCalls }
              : {}),
            ...(replayReasoning ? { reasoning_content: '' } : {}),
          });
        }
      } else if (entry.type === 'tool_result' && !entry.callId.startsWith('basic-')) {
        // 基础模式的 route-plan 记录没有对应的 assistant tool_calls，不能进 OpenAI tool 上下文。
        messages.push({
          role: 'tool',
          tool_call_id: entry.callId,
          content: truncate(entry.summary, TOOL_CONTENT_LIMIT) || '(空)',
        });
      }
    }
    return messages;
  }

  private async executeTool(
    call: LlmToolCall,
    signal: AbortSignalLike,
  ): Promise<AgentToolResult> {
    const tool = this.deps.tools.find((item) => item.name === call.function.name);
    if (!tool) return { ok: false, summary: `未知工具：${call.function.name}` };
    let args: Record<string, unknown>;
    try {
      const parsed = JSON.parse(call.function.arguments || '{}') as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('not object');
      }
      args = parsed as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        summary: `工具 ${call.function.name} 的参数不是合法 JSON 对象`,
      };
    }
    try {
      const result = await tool.execute(args, signal);
      return {
        ok: result.ok,
        summary: result.summary,
        ...(result.data !== undefined ? { data: result.data } : {}),
      };
    } catch (error) {
      if (isLocalAgentError(error)) return { ok: false, summary: error.message };
      return { ok: false, summary: '工具执行失败，请稍后重试' };
    }
  }

  private async runModel(
    id: string,
    runId: string,
    model: LocalAgentModel,
    signal: AbortSignalLike,
    emit: (event: AgentEventInput) => Promise<unknown>,
  ): Promise<void> {
    const branch = await this.store.activeBranch(id);
    const replayReasoning = needsReasoningReplay(model.config);
    const messages = this.buildMessages(branch, replayReasoning);
    const toolDefs = toLlmToolDefinitions(this.deps.tools);
    for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
      if (signal.aborted) throw abortError();
      const result = await model.client.chat(messages, toolDefs, {
        signal,
        onText: (delta) => {
          if (delta) void emit({ type: 'assistant_delta', delta });
        },
      });
      if (signal.aborted) throw abortError();
      const calls = result.toolCalls ?? [];
      if (calls.length === 0) {
        const content = result.content.trim();
        if (!content) throw new LocalAgentError('LLM_OUTPUT_INVALID', '模型没有返回内容');
        const entry = (await this.store.appendEntry(id, {
          type: 'message',
          role: 'assistant',
          content,
          mode: 'model',
          visibility: 'chat',
          runId,
        })) as AgentMessageEntry;
        await emit({
          type: 'assistant_message',
          entryId: entry.id,
          text: content,
          mode: 'model',
        });
        return;
      }
      await this.store.appendEntry(id, {
        type: 'message',
        role: 'assistant',
        content: result.content,
        mode: 'model',
        visibility: 'internal',
        toolCalls: calls,
        runId,
      });
      messages.push({
        role: 'assistant',
        content: result.content,
        tool_calls: calls,
        ...(replayReasoning || result.reasoningContent
          ? { reasoning_content: result.reasoningContent ?? '' }
          : {}),
      });
      for (const call of calls) {
        if (signal.aborted) throw abortError();
        await emit({
          type: 'tool_call',
          callId: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
        const outcome = await this.executeTool(call, signal);
        if (signal.aborted) throw abortError();
        const summary = truncate(outcome.summary, TOOL_CONTENT_LIMIT);
        await this.store.appendEntry(id, {
          type: 'tool_result',
          callId: call.id,
          name: call.function.name,
          ok: outcome.ok,
          summary,
          ...(outcome.data !== undefined ? { data: outcome.data } : {}),
          runId,
        });
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: summary || '(空)',
        });
        await emit({
          type: 'tool_result',
          callId: call.id,
          name: call.function.name,
          ok: outcome.ok,
          summary: truncate(outcome.summary, 1000),
          ...(outcome.data !== undefined ? { data: outcome.data } : {}),
        });
      }
    }
    throw new LocalAgentError('LIMIT', '处理步骤过多，已停止；请把问题拆小一些再试');
  }
}
