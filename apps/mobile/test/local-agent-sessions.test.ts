import { describe, expect, it } from 'vitest';
import { LocalAgentSessionStore, branchOf } from '../src/local-agent/sessions';
import type { AgentMessageEntry } from '../src/local-agent/sessions';
import { MemoryKeyValueStorage } from '../src/local-agent/storage';

describe('LocalAgentSessionStore', () => {
  it('创建会话、追加消息并更新标题与预览', async () => {
    const store = new LocalAgentSessionStore(
      new MemoryKeyValueStorage(),
      () => Date.parse('2026-12-31T10:00:00.000Z'),
    );
    const meta = await store.create();
    expect(meta.title).toBe('');
    expect(meta.running).toBe(false);

    const user = (await store.appendEntry(meta.id, {
      type: 'message',
      role: 'user',
      content: '重庆三天怎么玩',
      visibility: 'chat',
    })) as AgentMessageEntry;
    expect(user.parentId).toBeNull();

    const updated = await store.getMeta(meta.id);
    expect(updated.title).toBe('重庆三天怎么玩');
    expect(updated.preview).toBe('重庆三天怎么玩');
    expect(updated.messageCount).toBe(1);
    expect(updated.leafId).toBe(user.id);

    const assistant = (await store.appendEntry(meta.id, {
      type: 'message',
      role: 'assistant',
      content: '给你排了路线',
      visibility: 'chat',
    })) as AgentMessageEntry;
    expect(assistant.parentId).toBe(user.id);

    const detail = await store.get(meta.id);
    const branch = branchOf(detail.entries, detail.session.leafId);
    expect(branch.map((entry) => entry.id)).toEqual([user.id, assistant.id]);
  });

  it('按 seq 重放事件，并在运行中把游标退回 run_start 之前', async () => {
    const store = new LocalAgentSessionStore(new MemoryKeyValueStorage());
    const meta = await store.create();
    await store.appendEntry(meta.id, {
      type: 'message',
      role: 'user',
      content: '重庆',
      visibility: 'chat',
    });
    await store.appendEvent(meta.id, { type: 'run_start', runId: 'run-1' });
    await store.appendEvent(meta.id, { type: 'assistant_delta', delta: '你', runId: 'run-1' });
    await store.setRunning(meta.id, true, 'run-1');

    const detail = await store.get(meta.id);
    expect(detail.session.running).toBe(true);
    expect(detail.latestEventSeq).toBe(2);
    expect(detail.cursor).toBe(0);
    expect(await store.readEvents(meta.id, 1)).toHaveLength(1);
  });

  it('保留完整分支并 fork 出独立副本', async () => {
    const store = new LocalAgentSessionStore(new MemoryKeyValueStorage());
    const created = await store.create('重庆');
    await store.appendEntry(created.id, {
      type: 'message',
      role: 'user',
      content: '第一问',
      visibility: 'chat',
    });
    await store.appendEntry(created.id, {
      type: 'message',
      role: 'assistant',
      content: '第一答',
      visibility: 'chat',
    });
    await store.appendEntry(created.id, {
      type: 'message',
      role: 'user',
      content: '第二问',
      visibility: 'chat',
    });

    const fork = await store.fork(created.id);
    expect(fork.id).not.toBe(created.id);
    expect(fork.title).toBe('重庆 副本');
    const source = await store.activeBranch(created.id);
    const target = await store.activeBranch(fork.id);
    expect(target.map((entry) => entry.type === 'message' && entry.content)).toEqual(
      source.map((entry) => entry.type === 'message' && entry.content),
    );

    await store.remove(created.id);
    expect(await store.list()).toHaveLength(1);
    expect((await store.get(fork.id)).entries).toHaveLength(3);
  });

  it('恢复中断会话：写 interrupted 运行记录与 run_end 事件', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new LocalAgentSessionStore(storage);
    const meta = await store.create();
    await store.appendEntry(meta.id, {
      type: 'message',
      role: 'user',
      content: '中断前的问题',
      visibility: 'chat',
    });
    await store.setRunning(meta.id, true, 'run-old');
    await store.appendEvent(meta.id, { type: 'run_start', runId: 'run-old' });

    expect(await store.recoverInterrupted()).toBe(1);
    const detail = await store.get(meta.id);
    expect(detail.session.running).toBe(false);
    const lastEntry = detail.entries[detail.entries.length - 1];
    expect(lastEntry).toMatchObject({ type: 'run', runId: 'run-old', status: 'interrupted' });
    const events = await store.readEvents(meta.id);
    expect(events[events.length - 1]).toMatchObject({
      type: 'run_end',
      runId: 'run-old',
      status: 'interrupted',
    });
  });

  it('索引损坏时抛出可读错误，而不是静默丢会话', async () => {
    const storage = new MemoryKeyValueStorage();
    storage.set('lvyou.agent.session.v1.index', 'not-json');
    const store = new LocalAgentSessionStore(storage);
    await expect(store.list()).rejects.toThrow('本地会话索引损坏');
  });
});
