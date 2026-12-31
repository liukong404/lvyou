import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LlmToolCall } from './llm.js';

export const AGENT_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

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
  toolCalls?: LlmToolCall[];
  mode?: 'model' | 'basic';
  /** chat：展示在对话流；internal：工具循环中的中间 assistant / 工具结果，仅供上下文重建。 */
  visibility?: 'chat' | 'internal';
}

export interface AgentToolResultEntry extends EntryBase {
  type: 'tool_result';
  callId: string;
  name: string;
  ok: boolean;
  summary: string;
  /** 供 App 历史记录还原结构化视图（例如投喂任务卡、路线卡），不作为模型上下文。 */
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

interface SessionHeader {
  type: 'session';
  version: 1;
  id: string;
  createdAt: string;
}

function deriveTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean || '新对话';
}

function previewOf(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
}

function parseEntries(text: string): AgentEntry[] {
  const entries: AgentEntry[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as AgentEntry | SessionHeader;
      if (parsed.type !== 'session') entries.push(parsed as AgentEntry);
    } catch {
      // 单行损坏不影响其余历史读取。
    }
  }
  return entries;
}

function parseEvents(text: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as AgentEvent;
      if (typeof parsed.seq === 'number' && typeof parsed.type === 'string') events.push(parsed);
    } catch {
      // 忽略损坏的事件行。
    }
  }
  return events;
}

/**
 * 会话存储：每个会话一个目录，session.jsonl 为追加式 entry 树（id + parentId），
 * meta.json 记录活动叶节点与展示信息，events.jsonl 记录可按 seq 重放的运行事件。
 * 设计参考 Pi 的 session tree；不引入 Pi 依赖。
 */
export class AgentSessionStore {
  private readonly eventCache = new Map<string, AgentEvent[]>();
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly root: string,
    private readonly now: () => number = Date.now,
  ) {}

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  private sessionDir(id: string): string {
    return path.join(this.root, id);
  }
  private sessionFile(id: string): string {
    return path.join(this.sessionDir(id), 'session.jsonl');
  }
  private metaFile(id: string): string {
    return path.join(this.sessionDir(id), 'meta.json');
  }
  private eventsFile(id: string): string {
    return path.join(this.sessionDir(id), 'events.jsonl');
  }

  private enqueue<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(id) ?? Promise.resolve();
    const run = previous.then(task, task);
    this.chains.set(
      id,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async writeMeta(meta: AgentSessionMeta): Promise<void> {
    const file = this.metaFile(meta.id);
    const content = `${JSON.stringify(meta, null, 2)}\n`;
    // Windows 上并发读取/杀毒软件占用元数据文件时 rename 可能瞬时 EPERM/EBUSY；
    // 短暂重试而不是让这次运行静默丢失 running/leafId 状态。
    for (let attempt = 0; ; attempt += 1) {
      const temp = `${file}.${randomUUID()}.tmp`;
      await writeFile(temp, content, 'utf8');
      try {
        await rename(temp, file);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        await rm(temp, { force: true }).catch(() => undefined);
        if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES', 'ENOENT'].includes(code)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
      }
    }
  }

  private async readMeta(id: string): Promise<AgentSessionMeta> {
    if (!AGENT_SESSION_ID_PATTERN.test(id)) throw new Error('INVALID_SESSION_ID');
    const raw = await readFile(this.metaFile(id), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AgentSessionMeta>;
    if (typeof parsed.id !== 'string' || typeof parsed.createdAt !== 'string') {
      throw new Error('INVALID_SESSION_META');
    }
    return {
      id: parsed.id,
      title: typeof parsed.title === 'string' ? parsed.title : '',
      createdAt: parsed.createdAt,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : parsed.createdAt,
      leafId: typeof parsed.leafId === 'string' ? parsed.leafId : null,
      running: parsed.running === true,
      runId: typeof parsed.runId === 'string' ? parsed.runId : null,
      messageCount: typeof parsed.messageCount === 'number' ? parsed.messageCount : 0,
      preview: typeof parsed.preview === 'string' ? parsed.preview : '',
    };
  }

  async create(title?: string): Promise<AgentSessionMeta> {
    await this.init();
    const id = randomUUID();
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
    await mkdir(this.sessionDir(id), { recursive: true });
    const header: SessionHeader = { type: 'session', version: 1, id, createdAt: nowIso };
    await writeFile(this.sessionFile(id), `${JSON.stringify(header)}\n`, 'utf8');
    await this.writeMeta(meta);
    return meta;
  }

  async list(): Promise<AgentSessionMeta[]> {
    if (!existsSync(this.root)) return [];
    const entries = await readdir(this.root, { withFileTypes: true });
    const metas: AgentSessionMeta[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !AGENT_SESSION_ID_PATTERN.test(entry.name)) continue;
      try {
        metas.push(await this.readMeta(entry.name));
      } catch {
        // 跳过损坏的会话目录，不影响其余会话。
      }
    }
    metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return metas;
  }

  async getMeta(id: string): Promise<AgentSessionMeta> {
    return this.readMeta(id);
  }

  async renameSession(id: string, title: string): Promise<AgentSessionMeta> {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean) throw new Error('INVALID_TITLE');
    return this.enqueue(id, async () => {
      const meta = await this.readMeta(id);
      meta.title = clean;
      meta.updatedAt = new Date(this.now()).toISOString();
      await this.writeMeta(meta);
      return meta;
    });
  }

  async setRunning(id: string, running: boolean, runId: string | null): Promise<AgentSessionMeta> {
    return this.enqueue(id, async () => {
      const meta = await this.readMeta(id);
      meta.running = running;
      meta.runId = running ? runId : null;
      meta.updatedAt = new Date(this.now()).toISOString();
      await this.writeMeta(meta);
      return meta;
    });
  }

  async appendEntry(id: string, input: AgentEntryInput): Promise<AgentEntry> {
    return this.enqueue(id, async () => {
      const meta = await this.readMeta(id);
      const timestamp = new Date(this.now()).toISOString();
      const entry = { ...input, id: randomUUID(), parentId: meta.leafId, timestamp } as AgentEntry;
      await appendFile(this.sessionFile(id), `${JSON.stringify(entry)}\n`, 'utf8');
      meta.leafId = entry.id;
      meta.updatedAt = timestamp;
      if (entry.type === 'message') {
        const visible = entry.visibility !== 'internal';
        if (visible && (entry.role === 'user' || entry.content.trim())) {
          meta.messageCount += 1;
          meta.preview = previewOf(entry.content);
          if (!meta.title && entry.role === 'user') meta.title = deriveTitle(entry.content);
        }
      }
      await this.writeMeta(meta);
      return entry;
    });
  }

  private async loadEvents(id: string): Promise<AgentEvent[]> {
    const cached = this.eventCache.get(id);
    if (cached) return cached;
    const file = this.eventsFile(id);
    let events: AgentEvent[] = [];
    if (existsSync(file)) {
      try {
        events = parseEvents(await readFile(file, 'utf8'));
      } catch {
        events = [];
      }
    }
    this.eventCache.set(id, events);
    return events;
  }

  async appendEvent(id: string, input: AgentEventInput): Promise<AgentEvent> {
    return this.enqueue(id, async () => {
      await this.readMeta(id);
      const events = await this.loadEvents(id);
      const seq = (events[events.length - 1]?.seq ?? 0) + 1;
      const event = { ...input, seq, timestamp: new Date(this.now()).toISOString() } as AgentEvent;
      await appendFile(this.eventsFile(id), `${JSON.stringify(event)}\n`, 'utf8');
      events.push(event);
      return event;
    });
  }

  async readEvents(id: string, afterSeq = 0, limit = 500): Promise<AgentEvent[]> {
    await this.readMeta(id);
    const events = await this.loadEvents(id);
    return events.filter((event) => event.seq > afterSeq).slice(0, limit);
  }

  async latestEventSeq(id: string): Promise<number> {
    const events = await this.loadEvents(id);
    return events[events.length - 1]?.seq ?? 0;
  }

  async lastRunStartSeq(id: string): Promise<number> {
    const events = await this.loadEvents(id);
    for (let index = events.length - 1; index >= 0; index -= 1) {
      if (events[index]?.type === 'run_start') return events[index]!.seq;
    }
    return 0;
  }

  async get(id: string): Promise<AgentSessionDetail> {
    const meta = await this.readMeta(id);
    let entries: AgentEntry[] = [];
    if (existsSync(this.sessionFile(id))) {
      entries = parseEntries(await readFile(this.sessionFile(id), 'utf8'));
    }
    const latestEventSeq = await this.latestEventSeq(id);
    let cursor = latestEventSeq;
    if (meta.running) {
      const startSeq = await this.lastRunStartSeq(id);
      if (startSeq > 0) cursor = startSeq - 1;
    }
    return { session: meta, entries, latestEventSeq, cursor };
  }

  /** 活动分支：从 leafId 沿 parentId 回溯到根，返回从旧到新的顺序。 */
  async activeBranch(id: string): Promise<AgentEntry[]> {
    const detail = await this.get(id);
    return branchOf(detail.entries, detail.session.leafId);
  }

  async fork(id: string): Promise<AgentSessionMeta> {
    const detail = await this.get(id);
    const branch = branchOf(detail.entries, detail.session.leafId);
    const baseTitle = detail.session.title || '新对话';
    const created = await this.create(`${baseTitle} 副本`);
    for (const entry of branch) {
      const { id: _id, parentId: _parentId, timestamp: _timestamp, ...rest } = entry;
      await this.appendEntry(created.id, rest as AgentEntryInput);
    }
    return this.readMeta(created.id);
  }

  async remove(id: string): Promise<void> {
    if (!AGENT_SESSION_ID_PATTERN.test(id)) throw new Error('INVALID_SESSION_ID');
    await this.enqueue(id, async () => {
      await rm(this.sessionDir(id), { recursive: true, force: true });
      this.eventCache.delete(id);
    });
    this.chains.delete(id);
  }

  async clear(): Promise<void> {
    const metas = await this.list();
    for (const meta of metas) await this.remove(meta.id);
  }

  /** 网关重启后，把上次处理中的会话标记为 interrupted，保留历史供继续。 */
  async recoverInterrupted(): Promise<number> {
    let count = 0;
    for (const meta of await this.list()) {
      if (!meta.running) continue;
      const runId = meta.runId ?? 'unknown';
      try {
        await this.appendEntry(meta.id, {
          type: 'run',
          runId,
          status: 'interrupted',
          reason: '网关重启，上次运行中断',
        });
        await this.appendEvent(meta.id, { type: 'run_end', runId, status: 'interrupted' });
        await this.setRunning(meta.id, false, null);
        count += 1;
      } catch {
        // 单个会话修复失败不阻塞启动。
      }
    }
    return count;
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
