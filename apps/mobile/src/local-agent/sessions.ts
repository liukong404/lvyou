import { LocalAgentError } from './errors';
import type { LlmToolCall } from './llm';
import type { KeyValueStorage } from './storage';

export const AGENT_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const SESSION_STORE_LIMIT = 500;
const SESSION_PREFIX = 'lvyou.agent.session.v1';

interface EntryBase {
  id: string;
  parentId: string | null;
  timestamp: string;
  runId?: string;
}

export interface AgentMessageEntry extends EntryBase {
  type: 'message';
  role: 'user' | 'assistant';
  content: string;
  /** 用户随消息上传的图片（压缩后的 data URL），App 重启后仍可恢复。 */
  images?: AgentImageAttachment[];
  toolCalls?: LlmToolCall[];
  mode?: 'model' | 'basic';
  /** chat：展示在对话流；internal：工具循环中的中间 assistant / 工具结果，仅供上下文重建。 */
  visibility?: 'chat' | 'internal';
}

export interface AgentImageAttachment {
  dataUrl: string;
}

export interface AgentToolResultEntry extends EntryBase {
  type: 'tool_result';
  callId: string;
  name: string;
  ok: boolean;
  summary: string;
  data?: unknown;
}

export interface AgentRunEntry extends EntryBase {
  type: 'run';
  runId: string;
  status: 'started' | 'done' | 'aborted' | 'failed' | 'interrupted';
  error?: unknown;
  reason?: string;
}

export interface AgentSummaryEntry extends EntryBase {
  type: 'summary';
  text: string;
  firstKeptEntryId: string | null;
}

export type AgentEntry =
  | AgentMessageEntry
  | AgentToolResultEntry
  | AgentRunEntry
  | AgentSummaryEntry;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type AgentEntryInput = DistributiveOmit<AgentEntry, 'id' | 'parentId' | 'timestamp'>;

export interface AgentSessionMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  leafId: string | null;
  running: boolean;
  runId: string | null;
  messageCount: number;
  preview: string;
}

export interface AgentSessionDetail {
  session: AgentSessionMeta;
  entries: AgentEntry[];
  latestEventSeq: number;
  cursor: number;
}

export interface AgentEvent {
  seq: number;
  timestamp: string;
  type: string;
  runId?: string;
  [key: string]: unknown;
}

export type AgentEventInput = Omit<AgentEvent, 'seq' | 'timestamp'>;

export function localRandomId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

function deriveTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean || '新对话';
}

function previewOf(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new LocalAgentError('STORAGE', '本地会话数据损坏，无法读取。');
  }
  if (!Array.isArray(parsed)) {
    throw new LocalAgentError('STORAGE', '本地会话数据损坏，无法读取。');
  }
  return parsed.filter(
    (item): item is T => isRecord(item) && typeof item.id === 'string' && typeof item.type === 'string',
  );
}

function normalizeMeta(value: unknown): AgentSessionMeta | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.createdAt !== 'string') {
    return null;
  }
  return {
    id: value.id,
    title: typeof value.title === 'string' ? value.title : '',
    createdAt: value.createdAt,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : value.createdAt,
    leafId: typeof value.leafId === 'string' ? value.leafId : null,
    running: value.running === true,
    runId: typeof value.runId === 'string' ? value.runId : null,
    messageCount: typeof value.messageCount === 'number' ? value.messageCount : 0,
    preview: typeof value.preview === 'string' ? value.preview : '',
  };
}

/**
 * 本地会话存储：会话索引 + 每会话 meta/entries/events 三个键。
 * entries 保留 id/parentId 树结构，events 按 seq 重放；写入全部串行，避免 App 内并发丢状态。
 */
export class LocalAgentSessionStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: KeyValueStorage,
    private readonly now: () => number = Date.now,
  ) {}

  private metaKey(id: string): string {
    return `${SESSION_PREFIX}.${id}.meta`;
  }

  private entriesKey(id: string): string {
    return `${SESSION_PREFIX}.${id}.entries`;
  }

  private eventsKey(id: string): string {
    return `${SESSION_PREFIX}.${id}.events`;
  }

  private get indexKey(): string {
    return `${SESSION_PREFIX}.index`;
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private readIndex(): string[] {
    const raw = this.storage.get(this.indexKey);
    if (!raw) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new LocalAgentError('STORAGE', '本地会话索引损坏，无法读取。');
    }
    if (!Array.isArray(parsed)) {
      throw new LocalAgentError('STORAGE', '本地会话索引损坏，无法读取。');
    }
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string'))].filter(
      (id) => AGENT_SESSION_ID_PATTERN.test(id),
    );
  }

  private writeIndex(ids: readonly string[]): void {
    this.storage.set(this.indexKey, JSON.stringify([...new Set(ids)]));
  }

  private readMetaRaw(id: string): AgentSessionMeta {
    if (!AGENT_SESSION_ID_PATTERN.test(id)) {
      throw new LocalAgentError('NOT_FOUND', '会话不存在或已删除');
    }
    const raw = this.storage.get(this.metaKey(id));
    if (!raw) throw new LocalAgentError('NOT_FOUND', '会话不存在或已删除');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new LocalAgentError('STORAGE', '本地会话数据损坏，无法读取。');
    }
    const meta = normalizeMeta(parsed);
    if (!meta) throw new LocalAgentError('STORAGE', '本地会话数据损坏，无法读取。');
    return meta;
  }

  private writeMetaRaw(meta: AgentSessionMeta): void {
    this.storage.set(this.metaKey(meta.id), JSON.stringify(meta));
  }

  private readEntriesRaw(id: string): AgentEntry[] {
    return parseArray<AgentEntry>(this.storage.get(this.entriesKey(id)));
  }

  private writeEntriesRaw(id: string, entries: readonly AgentEntry[]): void {
    this.storage.set(this.entriesKey(id), JSON.stringify(entries));
  }

  private readEventsRaw(id: string): AgentEvent[] {
    const raw = this.storage.get(this.eventsKey(id));
    if (!raw) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new LocalAgentError('STORAGE', '本地会话事件损坏，无法读取。');
    }
    if (!Array.isArray(parsed)) {
      throw new LocalAgentError('STORAGE', '本地会话事件损坏，无法读取。');
    }
    return parsed.filter(
      (item): item is AgentEvent =>
        isRecord(item) &&
        typeof item.seq === 'number' &&
        typeof item.type === 'string' &&
        typeof item.timestamp === 'string',
    );
  }

  private writeEventsRaw(id: string, events: readonly AgentEvent[]): void {
    this.storage.set(this.eventsKey(id), JSON.stringify(events.slice(-SESSION_STORE_LIMIT)));
  }

  private createRaw(title?: string): AgentSessionMeta {
    const id = localRandomId();
    const nowIso = new Date(this.now()).toISOString();
    const meta: AgentSessionMeta = {
      id,
      title: (title ?? '').trim().slice(0, 80),
      createdAt: nowIso,
      updatedAt: nowIso,
      leafId: null,
      running: false,
      runId: null,
      messageCount: 0,
      preview: '',
    };
    this.writeMetaRaw(meta);
    this.storage.set(this.entriesKey(id), '[]');
    this.storage.set(this.eventsKey(id), '[]');
    const index = this.readIndex();
    if (!index.includes(id)) this.writeIndex([...index, id]);
    return meta;
  }

  private appendEntryRaw(id: string, input: AgentEntryInput): AgentEntry {
    const meta = this.readMetaRaw(id);
    const entries = this.readEntriesRaw(id);
    const timestamp = new Date(this.now()).toISOString();
    const entry = {
      ...input,
      id: localRandomId(),
      parentId: meta.leafId,
      timestamp,
    } as AgentEntry;
    entries.push(entry);
    this.writeEntriesRaw(id, entries);
    meta.leafId = entry.id;
    meta.updatedAt = timestamp;
    if (entry.type === 'message') {
      const visible = entry.visibility !== 'internal';
      if (visible && (entry.role === 'user' || entry.content.trim())) {
        const hasImages = entry.role === 'user' && Boolean(entry.images?.length);
        meta.messageCount += 1;
        meta.preview = previewOf(entry.content) || (hasImages ? '图片' : '');
        if (!meta.title && entry.role === 'user') {
          meta.title = entry.content.trim()
            ? deriveTitle(entry.content)
            : hasImages
              ? '图片对话'
              : '新对话';
        }
      }
    }
    this.writeMetaRaw(meta);
    return entry;
  }

  private appendEventRaw(id: string, input: AgentEventInput): AgentEvent {
    this.readMetaRaw(id);
    const events = this.readEventsRaw(id);
    const seq = (events[events.length - 1]?.seq ?? 0) + 1;
    const event = {
      ...input,
      seq,
      timestamp: new Date(this.now()).toISOString(),
    } as AgentEvent;
    events.push(event);
    this.writeEventsRaw(id, events);
    return event;
  }

  private setRunningRaw(id: string, running: boolean, runId: string | null): AgentSessionMeta {
    const meta = this.readMetaRaw(id);
    meta.running = running;
    meta.runId = running ? runId : null;
    meta.updatedAt = new Date(this.now()).toISOString();
    this.writeMetaRaw(meta);
    return meta;
  }

  private latestEventSeqRaw(id: string): number {
    const events = this.readEventsRaw(id);
    return events[events.length - 1]?.seq ?? 0;
  }

  private lastRunStartSeqRaw(id: string): number {
    const events = this.readEventsRaw(id);
    for (let index = events.length - 1; index >= 0; index -= 1) {
      if (events[index]?.type === 'run_start') return events[index]!.seq;
    }
    return 0;
  }

  private getRaw(id: string): AgentSessionDetail {
    const meta = this.readMetaRaw(id);
    const entries = this.readEntriesRaw(id);
    const latestEventSeq = this.latestEventSeqRaw(id);
    let cursor = latestEventSeq;
    if (meta.running) {
      const startSeq = this.lastRunStartSeqRaw(id);
      if (startSeq > 0) cursor = startSeq - 1;
    }
    return { session: meta, entries, latestEventSeq, cursor };
  }

  private activeBranchRaw(id: string): AgentEntry[] {
    const detail = this.getRaw(id);
    return branchOf(detail.entries, detail.session.leafId);
  }

  list(): Promise<AgentSessionMeta[]> {
    return this.enqueue(() => {
      const ids = this.readIndex();
      const metas: AgentSessionMeta[] = [];
      for (const id of ids) {
        try {
          metas.push(this.readMetaRaw(id));
        } catch {
          // 单个会话损坏不阻塞其余会话读取。
        }
      }
      metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return metas;
    });
  }

  create(title?: string): Promise<AgentSessionMeta> {
    return this.enqueue(() => this.createRaw(title));
  }

  getMeta(id: string): Promise<AgentSessionMeta> {
    return this.enqueue(() => this.readMetaRaw(id));
  }

  renameSession(id: string, title: string): Promise<AgentSessionMeta> {
    return this.enqueue(() => {
      const clean = title.replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!clean) throw new LocalAgentError('BAD_REQUEST', '会话标题不能为空');
      const meta = this.readMetaRaw(id);
      meta.title = clean;
      meta.updatedAt = new Date(this.now()).toISOString();
      this.writeMetaRaw(meta);
      return meta;
    });
  }

  setRunning(id: string, running: boolean, runId: string | null): Promise<AgentSessionMeta> {
    return this.enqueue(() => this.setRunningRaw(id, running, runId));
  }

  appendEntry(id: string, input: AgentEntryInput): Promise<AgentEntry> {
    return this.enqueue(() => this.appendEntryRaw(id, input));
  }

  appendEvent(id: string, input: AgentEventInput): Promise<AgentEvent> {
    return this.enqueue(() => this.appendEventRaw(id, input));
  }

  readEvents(id: string, afterSeq = 0, limit = 500): Promise<AgentEvent[]> {
    return this.enqueue(() => {
      this.readMetaRaw(id);
      return this.readEventsRaw(id)
        .filter((event) => event.seq > afterSeq)
        .slice(0, limit);
    });
  }

  latestEventSeq(id: string): Promise<number> {
    return this.enqueue(() => {
      this.readMetaRaw(id);
      return this.latestEventSeqRaw(id);
    });
  }

  get(id: string): Promise<AgentSessionDetail> {
    return this.enqueue(() => this.getRaw(id));
  }

  activeBranch(id: string): Promise<AgentEntry[]> {
    return this.enqueue(() => this.activeBranchRaw(id));
  }

  fork(id: string): Promise<AgentSessionMeta> {
    return this.enqueue(() => {
      const detail = this.getRaw(id);
      const branch = branchOf(detail.entries, detail.session.leafId);
      const created = this.createRaw(`${detail.session.title || '新对话'} 副本`);
      for (const entry of branch) {
        const { id: _id, parentId: _parentId, timestamp: _timestamp, ...rest } = entry;
        this.appendEntryRaw(created.id, rest as AgentEntryInput);
      }
      return this.readMetaRaw(created.id);
    });
  }

  remove(id: string): Promise<void> {
    return this.enqueue(() => {
      if (!AGENT_SESSION_ID_PATTERN.test(id)) {
        throw new LocalAgentError('NOT_FOUND', '会话不存在或已删除');
      }
      this.readMetaRaw(id);
      this.storage.remove(this.metaKey(id));
      this.storage.remove(this.entriesKey(id));
      this.storage.remove(this.eventsKey(id));
      this.writeIndex(this.readIndex().filter((item) => item !== id));
    });
  }

  clear(): Promise<void> {
    return this.enqueue(() => {
      for (const id of this.readIndex()) {
        this.storage.remove(this.metaKey(id));
        this.storage.remove(this.entriesKey(id));
        this.storage.remove(this.eventsKey(id));
      }
      this.writeIndex([]);
    });
  }

  /** App 重启后，把上次处理中的会话标记为 interrupted，保留历史供继续。 */
  recoverInterrupted(): Promise<number> {
    return this.enqueue(() => {
      let count = 0;
      for (const id of this.readIndex()) {
        let meta: AgentSessionMeta;
        try {
          meta = this.readMetaRaw(id);
        } catch {
          continue;
        }
        if (!meta.running) continue;
        const runId = meta.runId ?? 'unknown';
        try {
          this.appendEntryRaw(id, {
            type: 'run',
            runId,
            status: 'interrupted',
            reason: 'App 上次运行中断',
          });
          this.appendEventRaw(id, { type: 'run_end', runId, status: 'interrupted' });
          this.setRunningRaw(id, false, null);
          count += 1;
        } catch {
          // 单个会话修复失败不阻塞启动。
        }
      }
      return count;
    });
  }
}

/** 从 entries 中按 leafId 回溯出活动分支（旧 → 新）。 */
export function branchOf(entries: readonly AgentEntry[], leafId: string | null): AgentEntry[] {
  if (!leafId) return [];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const chain: AgentEntry[] = [];
  const seen = new Set<string>();
  let current = byId.get(leafId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  chain.reverse();
  return chain;
}
