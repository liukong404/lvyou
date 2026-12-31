import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AgentSessionStore } from './agent-sessions.js';
import type {
  AgentEntry,
  AgentEvent,
  AgentEventInput,
  AgentMessageEntry,
  AgentSessionDetail,
  AgentSessionMeta,
  AgentSummaryEntry,
} from './agent-sessions.js';
import { createAgentTools, loadSkillRegistry, toLlmToolDefinitions } from './agent-tools.js';
import type { AgentTool, AgentToolResult, AgentXhsDeps, SkillRegistry } from './agent-tools.js';
import { GuideError, isGuideError, publicError, redactSecrets } from './errors.js';
import type { GraphChatResult, GraphChatService } from './graph-chat.js';
import type { GraphFeedService } from './graph-feed.js';
import type { LlmChatClient, LlmChatMessage, LlmClient, LlmToolCall } from './llm.js';
import { needsReasoningReplay } from './llm.js';
import { activeLlm } from './llm-runtime.js';
import type { LlmRuntime } from './llm-runtime.js';
import type { GuideConfig } from './types.js';

export interface AgentServiceDeps {
  config: GuideConfig;
  feed: Pick<GraphFeedService, 'submit' | 'getJob'>;
  chat: Pick<GraphChatService, 'chat' | 'planRoutes'>;
  llm: LlmClient | LlmRuntime | null;
  /** 小红书工具依赖：按用户取自己的会话，并提供搜索/读笔记能力。 */
  xhs?: AgentXhsDeps;
  store?: AgentSessionStore;
  skills?: SkillRegistry;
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
  controller: AbortController;
  done: Promise<void>;
}

const MAX_TOOL_STEPS = 6;
const TOOL_CONTENT_LIMIT = 4000;

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function sessionNotFound(): GuideError {
  return new GuideError('NOT_FOUND', '会话不存在或已删除');
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError');
}

function messageText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 旅行 Agent 运行时（参考 Pi 的 session tree + agent loop + events + abort，不复用 Pi 代码）。
 * - 每次 sendMessage 追加一条 user message，然后异步执行一次 run；
 * - run 通过事件日志（seq）让 App 轮询流式文本、工具调用与最终结果；
 * - 无模型时走基础模式（投喂链接 / 确定性规划），结果同样写回会话历史。
 */
export class AgentService {
  private readonly store: AgentSessionStore;
  private readonly skills: SkillRegistry;
  private readonly tools: AgentTool[];
  /** 会话 → 用户标识（内存索引）；用于小红书工具取该用户自己的登录态。 */
  private readonly sessionUsers = new Map<string, string | undefined>();
  private readonly running = new Map<string, RunState>();
  /** 已释放运行态、正在落 run_end 的会话；事件轮询期间仍视为 running，避免客户端提前收尾。 */
  private readonly finishing = new Map<string, string>();
  private readonly log: (line: string) => void;

  constructor(private readonly deps: AgentServiceDeps) {
    this.store =
      deps.store ?? new AgentSessionStore(path.join(deps.config.dataDir, 'agent-sessions'), deps.now);
    this.skills = deps.skills ?? loadSkillRegistry();
    this.tools = createAgentTools({
      config: deps.config,
      feed: deps.feed,
      chat: deps.chat,
      skills: this.skills,
      ...(deps.xhs ? { xhs: deps.xhs } : {}),
    });
    this.log = deps.log ?? ((line: string) => console.error(line));
  }

  async init(): Promise<void> {
    await this.store.init();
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
    if (!clean) throw new GuideError('BAD_REQUEST', '会话标题不能为空');
    if (clean.length > 80) throw new GuideError('LIMIT', '会话标题过长');
    try {
      return await this.store.renameSession(id, clean);
    } catch {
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
      this.sessionUsers.delete(id);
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
      const cursor = events.length > 0 ? events[events.length - 1]!.seq : Math.max(0, Math.floor(afterSeq));
      return { events, running: this.isRunning(id) || this.finishing.has(id), cursor };
    } catch {
      throw sessionNotFound();
    }
  }

  async sendMessage(id: string, text: string, userId?: string): Promise<AgentRunStart> {
    const message = messageText(text);
    if (!message) throw new GuideError('BAD_REQUEST', '请输入消息');
    if (message.length > 8000) throw new GuideError('LIMIT', '消息过长，请分段发送');
    let meta: AgentSessionMeta;
    try {
      meta = await this.store.getMeta(id);
    } catch {
      throw sessionNotFound();
    }
    if (this.running.has(id) || meta.running) {
      throw new GuideError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    if (userId) this.sessionUsers.set(id, userId);
    const userEntry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'user',
      content: message,
      visibility: 'chat',
    })) as AgentMessageEntry;
    return this.startRun(id, userEntry, this.sessionUsers.get(id));
  }

  async continueSession(id: string, userId?: string): Promise<{ runId: string; sessionId: string; cursor: number }> {
    let detail: AgentSessionDetail;
    try {
      detail = await this.store.get(id);
    } catch {
      throw sessionNotFound();
    }
    if (this.running.has(id) || detail.session.running) {
      throw new GuideError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    if (userId) this.sessionUsers.set(id, userId);
    const branch = await this.store.activeBranch(id);
    const lastChat = [...branch].reverse().find(
      (entry): entry is AgentMessageEntry =>
        entry.type === 'message' && entry.visibility !== 'internal',
    );
    if (!lastChat) throw new GuideError('BAD_REQUEST', '当前会话还没有可继续的内容');
    if (lastChat.role === 'user') {
      const started = await this.startRun(id, lastChat, this.sessionUsers.get(id));
      return { runId: started.runId, sessionId: id, cursor: started.cursor };
    }
    const userEntry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'user',
      content: '继续',
      visibility: 'chat',
    })) as AgentMessageEntry;
    const started = await this.startRun(id, userEntry, this.sessionUsers.get(id));
    return { runId: started.runId, sessionId: id, cursor: started.cursor };
  }

  async retrySession(id: string, userId?: string): Promise<{ runId: string; sessionId: string; cursor: number }> {
    const branch = await this.store.activeBranch(id).catch(() => {
      throw sessionNotFound();
    });
    if (this.running.has(id)) {
      throw new GuideError('CONFLICT', '当前会话仍在处理中，请先停止或等待完成');
    }
    if (userId) this.sessionUsers.set(id, userId);
    const lastUser = [...branch].reverse().find(
      (entry): entry is AgentMessageEntry =>
        entry.type === 'message' && entry.role === 'user' && entry.visibility !== 'internal',
    );
    if (!lastUser) throw new GuideError('BAD_REQUEST', '当前会话还没有可重试的消息');
    const started = await this.startRun(id, lastUser, this.sessionUsers.get(id));
    return { runId: started.runId, sessionId: id, cursor: started.cursor };
  }

  abort(id: string): boolean {
    const state = this.running.get(id);
    if (!state) return false;
    state.controller.abort();
    return true;
  }

  private async startRun(id: string, userEntry: AgentMessageEntry, userId?: string): Promise<AgentRunStart> {
    const cursor = await this.store.latestEventSeq(id);
    const runId = randomUUID();
    const controller = new AbortController();
    const state: RunState = { runId, controller, done: Promise.resolve() };
    this.running.set(id, state);
    try {
      await this.store.setRunning(id, true, runId);
    } catch (error) {
      this.running.delete(id);
      throw error;
    }
    state.done = this.run(id, runId, controller, userEntry, userId).catch((error) => {
      this.log(
        `[agent] run ${runId} 未处理异常：${redactSecrets(
          error instanceof Error ? error.message : String(error),
          [this.deps.config.llm?.apiKey ?? '', this.deps.config.envCookie ?? ''],
        )}`,
      );
    });
    return { runId, sessionId: id, cursor, userEntry };
  }

  private async run(
    id: string,
    runId: string,
    controller: AbortController,
    userEntry: AgentMessageEntry,
    userId?: string,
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
      const llm = activeLlm(this.deps.llm);
      if (!llm || typeof llm.chat !== 'function') {
        await this.runBasic(id, runId, userEntry.content, signal, emit);
      } else {
        await this.runModel(id, runId, llm as LlmClient & LlmChatClient, signal, emit, userId);
      }
      if (signal.aborted) status = 'aborted';
    } catch (error) {
      if (isAbort(error, signal)) {
        status = 'aborted';
      } else {
        status = 'failed';
        const guide = isGuideError(error)
          ? error
          : new GuideError('UPSTREAM', '助手处理失败，请稍后重试', { retryable: true });
        errorPayload = publicError(guide);
        this.log(
          `[agent] run ${runId} failed: ${redactSecrets(guide.message, [
            this.deps.config.llm?.apiKey ?? '',
            this.deps.config.envCookie ?? '',
          ])}`,
        );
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
      this.log(
        `[agent] run ${runId} 状态写入失败：${redactSecrets(
          error instanceof Error ? error.message : String(error),
          [this.deps.config.llm?.apiKey ?? '', this.deps.config.envCookie ?? ''],
        )}`,
      );
    } finally {
      // 先释放运行态再落 run_end：客户端看到 run_end 后立刻发 continue/retry/getSession
      // 时不能再被判为“仍在处理中”（全量并行测试下曾暴露此竞态）。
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
    message: string,
    signal: AbortSignal,
    emit: (event: AgentEventInput) => Promise<unknown>,
  ): Promise<void> {
    if (signal.aborted) throw abortError();
    const result: GraphChatResult = await this.deps.chat.chat(message);
    if (signal.aborted) throw abortError();
    const mode = 'basic' as const;
    const entry = (await this.store.appendEntry(id, {
      type: 'message',
      role: 'assistant',
      content: result.answer,
      mode,
      visibility: 'chat',
      runId,
    })) as AgentMessageEntry;
    await emit({
      type: 'assistant_message',
      entryId: entry.id,
      text: result.answer,
      mode,
    });
    if (result.type === 'route-plan') {
      await emit({
        type: 'tool_result',
        callId: `basic-${runId}`,
        name: 'search_routes',
        ok: true,
        summary: result.answer,
        data: result,
      });
    } else if (result.type === 'feed') {
      await emit({
        type: 'tool_result',
        callId: `basic-${runId}`,
        name: 'feed_xhs_note',
        ok: true,
        summary: result.answer,
        data: { feed: result },
      });
    }
  }

  private systemPrompt(): string {
    const now = new Date(this.deps.now?.() ?? Date.now());
    const skills = this.skills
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
      '3. 用户想找小红书上的攻略、路线或美食时，调用 search_xhs 搜索（支持综合/最新/最多点赞），从结果中挑选相关笔记后用 read_xhs_note 读取正文，再结合图库回答并附上来源链接；用户消息里直接有小红书链接时，一次只处理一篇，调用 feed_xhs_note 投喂。只有工具结果显示任务 done 或已入库时才说已入库；未配置模型等失败原因要如实转述，不要索要或输出密钥。',
      '4. search_xhs 返回 loginRequired=true 表示用户还没登录自己的小红书账号：明确告诉用户点击对话里的“登录小红书”入口登录后再试；不要声称已经搜索或编造搜索结果。',
      '5. 技能是按需加载的说明文档：先看下面的技能列表，需要时调用 load_skill 读取全文再照做。',
      '6. 最终回答用简洁中文：先给结论/方案，再给必要理由、冲突说明与来源。可以使用简单 Markdown（列表、加粗、链接），不要使用表格、HTML 或任何 emoji，不要输出模型配置、密钥、Token、Cookie 等敏感信息。',
      '可用技能：',
      skills || '（暂无）',
    ].join('\n');
  }

  private buildMessages(branch: readonly AgentEntry[]): LlmChatMessage[] {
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
    const replayReasoning = needsReasoningReplay(this.deps.config.llm);
    for (const entry of branch.slice(start === 0 ? 0 : start + 1)) {
      if (entry.type === 'message') {
        if (entry.role === 'user') {
          messages.push({ role: 'user', content: entry.content });
        } else if (entry.content.trim() || (entry.toolCalls && entry.toolCalls.length > 0)) {
          messages.push({
            role: 'assistant',
            content: entry.content,
            ...(entry.toolCalls && entry.toolCalls.length > 0 ? { tool_calls: entry.toolCalls } : {}),
            ...(replayReasoning ? { reasoning_content: '' } : {}),
          });
        }
      } else if (entry.type === 'tool_result') {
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
    signal: AbortSignal,
    userId?: string,
  ): Promise<AgentToolResult> {
    const tool = this.tools.find((item) => item.name === call.function.name);
    if (!tool) return { ok: false, summary: `未知工具：${call.function.name}` };
    let args: Record<string, unknown>;
    try {
      const parsed = JSON.parse(call.function.arguments || '{}') as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
      args = parsed as Record<string, unknown>;
    } catch {
      return { ok: false, summary: `工具 ${call.function.name} 的参数不是合法 JSON 对象` };
    }
    try {
      const result = await tool.execute(args, signal, { userId });
      return {
        ok: result.ok,
        summary: result.summary,
        ...(result.data !== undefined ? { data: result.data } : {}),
      };
    } catch (error) {
      if (isGuideError(error)) return { ok: false, summary: error.message };
      return { ok: false, summary: '工具执行失败，请稍后重试' };
    }
  }

  private async runModel(
    id: string,
    runId: string,
    llm: LlmClient & LlmChatClient,
    signal: AbortSignal,
    emit: (event: AgentEventInput) => Promise<unknown>,
    userId?: string,
  ): Promise<void> {
    const branch = await this.store.activeBranch(id);
    const messages = this.buildMessages(branch);
    const toolDefs = toLlmToolDefinitions(this.tools);
    const replayReasoning = needsReasoningReplay(this.deps.config.llm);
    for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
      if (signal.aborted) throw abortError();
      const result = await llm.chat(messages, toolDefs, {
        signal,
        onText: (delta) => {
          if (delta) void emit({ type: 'assistant_delta', delta });
        },
      });
      if (signal.aborted) throw abortError();
      const calls = result.toolCalls ?? [];
      if (calls.length === 0) {
        const content = result.content.trim();
        if (!content) throw new GuideError('LLM_OUTPUT_INVALID', '模型没有返回内容');
        const entry = (await this.store.appendEntry(id, {
          type: 'message',
          role: 'assistant',
          content,
          mode: 'model',
          visibility: 'chat',
          runId,
        })) as AgentMessageEntry;
        await emit({ type: 'assistant_message', entryId: entry.id, text: content, mode: 'model' });
        return;
      }
      const assistantEntry = (await this.store.appendEntry(id, {
        type: 'message',
        role: 'assistant',
        content: result.content,
        mode: 'model',
        visibility: 'internal',
        toolCalls: calls,
        runId,
      })) as AgentMessageEntry;
      messages.push({
        role: 'assistant',
        content: result.content,
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
        ...(replayReasoning || result.reasoningContent
          ? { reasoning_content: result.reasoningContent ?? '' }
          : {}),
      });
      void assistantEntry;
      for (const call of calls) {
        if (signal.aborted) throw abortError();
        await emit({
          type: 'tool_call',
          callId: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
        const outcome = await this.executeTool(call, signal, userId);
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
    throw new GuideError('LIMIT', '处理步骤过多，已停止；请把问题拆小一些再试');
  }
}
