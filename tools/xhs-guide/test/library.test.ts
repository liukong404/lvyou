import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { XhsApiClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import { GuideService } from '../src/service.js';
import type { DraftStore, SessionStore } from '../src/store.js';
import {
  importLibraryNote,
  listLibrary,
  readLibraryNote,
  setLibraryNoteHidden,
} from '../src/library.js';
import { catchGuideErrorAsync, makeNote, NOTE_ID, NOTE_ID_2, TEST_COOKIE, TRIP_ULID } from './helpers.js';

const BATCH_ID = '2026-12-31-test-01';
const MANUAL_ID = '64a1b2c3d4e5f60718293a4d';

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function makeLibrary(): Promise<{ root: string; batch: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'lvyou-library-'));
  const batch = path.join(root, BATCH_ID);
  const first = makeNote({
    noteId: NOTE_ID,
    title: '重庆三日路线',
    stats: { liked: 100, collected: 50, commented: 3, shared: 1 },
    tags: ['重庆', '路线'],
    source: 'page',
  });
  const second = makeNote({
    noteId: NOTE_ID_2,
    title: '重庆美食清单',
    desc: '火锅与小面。',
    stats: { liked: 20, collected: 10, commented: 1, shared: 0 },
    tags: ['重庆', '美食'],
    source: 'page',
  });
  await writeJson(path.join(batch, 'manifest.json'), {
    schemaVersion: 1,
    batchId: BATCH_ID,
    city: { name: '重庆', adminCode: '500000' },
    collectedAt: '2026-12-31',
    notes: [
      { noteId: NOTE_ID, file: `notes/${NOTE_ID}.json`, primaryCategory: 'route', title: first.title },
      { noteId: NOTE_ID_2, file: `notes/${NOTE_ID_2}.json`, primaryCategory: 'food', title: second.title },
    ],
  });
  await writeJson(path.join(batch, 'notes', `${NOTE_ID}.json`), { summary: '三天两夜路线摘要' });
  await writeJson(path.join(batch, 'notes', `${NOTE_ID_2}.json`), { summary: '美食摘要' });
  await writeJson(path.join(batch, 'candidates', 'raw', `${NOTE_ID}.json`), {
    capturedAt: '2026-12-31T00:00:00.000Z',
    capturedVia: 'test',
    note: first,
  });
  await writeJson(path.join(batch, 'candidates', 'raw', `${NOTE_ID_2}.json`), {
    capturedAt: '2026-12-31T00:00:00.000Z',
    capturedVia: 'test',
    note: second,
  });
  const third = makeNote({ noteId: MANUAL_ID, title: '用户刚挑的文章', desc: '一篇值得收录的笔记。' });
  await writeJson(path.join(batch, 'candidates', 'raw', `${MANUAL_ID}.json`), {
    capturedAt: '2026-12-31T00:00:00.000Z',
    capturedVia: 'test',
    note: third,
  });
  return { root, batch };
}

let root = '';
let batch = '';

beforeEach(async () => {
  ({ root, batch } = await makeLibrary());
});

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe('本地素材库', () => {
  it('列出正式素材摘要，过滤未入选的原始候选', async () => {
    const catalog = await listLibrary(root);
    expect(catalog.warnings).toEqual([]);
    expect(catalog.totalNotes).toBe(2);
    const notes = catalog.batches[0]!.notes;
    expect(notes.map((note) => note.noteId)).toEqual([NOTE_ID, NOTE_ID_2]);
    expect(notes[0]).toMatchObject({
      batchId: BATCH_ID,
      title: '重庆三日路线',
      author: '测试作者',
      origin: 'formal',
      summary: '三天两夜路线摘要',
      category: ['route'],
    });
    expect(notes[0]!.stats.liked).toBe(100);
    expect(catalog.batches[0]!.counts).toEqual({ total: 2, route: 1, spot: 0, food: 1, planning: 0 });
  });

  it('按批次与 noteId 读取原始 XhsNote，不访问网络', async () => {
    const note = await readLibraryNote(root, BATCH_ID, NOTE_ID);
    expect(note.noteId).toBe(NOTE_ID);
    expect(note.title).toBe('重庆三日路线');
    expect(note.desc).toContain('解放碑');
  });

  it('复用已存在的原始文件并追加为手动素材；再次导入按 noteId 去重', async () => {
    const rawPath = path.join(batch, 'candidates', 'raw', `${MANUAL_ID}.json`);
    const before = await readFile(rawPath, 'utf8');
    const third = makeNote({ noteId: MANUAL_ID, title: '用户刚挑的文章' });
    const first = await importLibraryNote(root, third, { batchId: BATCH_ID, category: 'route' });
    expect(first.status).toBe('added');
    expect(first.origin).toBe('manual');
    const after = await readFile(rawPath, 'utf8');
    expect(after).toBe(before);
    const catalog = await listLibrary(root);
    expect(catalog.totalNotes).toBe(3);
    expect(catalog.batches[0]!.notes.at(-1)).toMatchObject({
      noteId: MANUAL_ID,
      origin: 'manual',
      category: ['route'],
      summary: null,
    });
    const again = await importLibraryNote(root, third, { batchId: BATCH_ID });
    expect(again.status).toBe('already-manual');
    const manual = JSON.parse(await readFile(path.join(batch, 'manual.json'), 'utf8')) as { notes: unknown[] };
    expect(manual.notes).toHaveLength(1);
  });

  it('新文章没有原始文件时写入原始抓取文件；既有的正式素材不重复加入', async () => {
    const freshId = '64a1b2c3d4e5f60718293a4e';
    const fresh = makeNote({ noteId: freshId, title: '新收藏' });
    const added = await importLibraryNote(root, fresh, { batchId: BATCH_ID, category: ['food', 'planning'] });
    expect(added.status).toBe('added');
    const raw = JSON.parse(
      await readFile(path.join(batch, 'candidates', 'raw', `${freshId}.json`), 'utf8'),
    ) as { capturedVia: string; note: { noteId: string } };
    expect(raw.capturedVia).toBe('manual-import');
    expect(raw.note.noteId).toBe(freshId);
    const formal = await importLibraryNote(root, makeNote({ noteId: NOTE_ID }), { batchId: BATCH_ID });
    expect(formal.status).toBe('already-formal');
    expect(formal.origin).toBe('formal');
  });

  it('下架只写 hidden 清单，原始文件与正式笔记仍在；重新导入可恢复', async () => {
    const hidden = await setLibraryNoteHidden(root, BATCH_ID, NOTE_ID, true, '不想用这篇');
    expect(hidden).toEqual({ batchId: BATCH_ID, noteId: NOTE_ID, hidden: true, origin: 'formal' });
    expect((await listLibrary(root)).batches[0]!.notes.map((note) => note.noteId)).toEqual([NOTE_ID_2]);
    const missing = await catchGuideErrorAsync(() => readLibraryNote(root, BATCH_ID, NOTE_ID));
    expect(missing.code).toBe('NOT_FOUND');
    await expect(readFile(path.join(batch, 'candidates', 'raw', `${NOTE_ID}.json`), 'utf8')).resolves.toContain(NOTE_ID);
    await expect(readFile(path.join(batch, 'notes', `${NOTE_ID}.json`), 'utf8')).resolves.toContain('三天两夜');
    const restored = await importLibraryNote(root, makeNote({ noteId: NOTE_ID }), { batchId: BATCH_ID });
    expect(restored.status).toBe('restored');
    expect((await listLibrary(root)).totalNotes).toBe(2);
  });

  it('隐藏手动素材后可从列表移除，恢复后可再次读取', async () => {
    const third = makeNote({ noteId: MANUAL_ID, title: '用户刚挑的文章' });
    await importLibraryNote(root, third, { batchId: BATCH_ID });
    await setLibraryNoteHidden(root, BATCH_ID, MANUAL_ID, true);
    expect((await listLibrary(root)).batches[0]!.notes.map((note) => note.noteId)).not.toContain(MANUAL_ID);
    const unhidden = await setLibraryNoteHidden(root, BATCH_ID, MANUAL_ID, false);
    expect(unhidden.hidden).toBe(false);
    expect((await listLibrary(root)).totalNotes).toBe(3);
  });

  it('拒绝不在素材库的 noteId、非法 batchId 与不存在的批次', async () => {
    const error = await catchGuideErrorAsync(() => readLibraryNote(root, BATCH_ID, '64a1b2c3d4e5f60718293a4f'));
    expect(error.code).toBe('NOT_FOUND');
    const emptyCatalog = await listLibrary(path.join(root, 'not-a-library'));
    expect(emptyCatalog.batches).toEqual([]);
    expect(emptyCatalog.warnings.length).toBeGreaterThan(0);
    const badId = await catchGuideErrorAsync(() => importLibraryNote(root, makeNote({ noteId: MANUAL_ID }), {
      batchId: '../escape',
    }));
    expect(badId.code).toBe('BAD_REQUEST');
    const missingBatch = await catchGuideErrorAsync(() => importLibraryNote(root, makeNote({ noteId: MANUAL_ID }), {
      batchId: 'not-exist',
    }));
    expect(missingBatch.code).toBe('NOT_FOUND');
  });
});

describe('GuideService 本地素材引用', () => {
  it('buildPack 使用本地素材生成素材草稿，不调用小红书客户端', async () => {
    const clientGetNote = vi.fn(async () => {
      throw new Error('不应访问小红书');
    });
    const client = {
      getNote: clientGetNote,
      search: vi.fn(),
      verifySession: vi.fn(),
    } as unknown as XhsApiClient;
    const session = {
      getCookie: () => TEST_COOKIE,
      status: () => ({
        configured: true,
        hasA1: true,
        hasWebSession: true,
        source: 'file' as const,
        updatedAt: null,
      }),
    } as unknown as SessionStore;
    const drafts = {
      save: async () => {},
      read: async () => {
        throw new Error('not used');
      },
      zip: async () => new Uint8Array(),
      delete: async () => {},
    } as unknown as DraftStore;
    const config = { ...loadConfig({}), libraryDir: root };
    const service = new GuideService({
      config,
      session,
      client,
      drafts,
      llm: null,
      fetchImpl: (async () => {
        throw new Error('测试不应发起网络请求');
      }) as unknown as typeof fetch,
    });
    const result = await service.buildPack({
      cityAdminCode: '500000',
      startDate: '2027-01-01',
      endDate: '2027-01-03',
      notes: [
        { noteId: NOTE_ID, library: true, batchId: BATCH_ID },
        { noteId: NOTE_ID_2, library: true, batchId: BATCH_ID },
      ],
      includeImages: false,
      tripId: TRIP_ULID,
    });
    expect(result.mode).toBe('material');
    expect(result.pack.sources).toHaveLength(2);
    expect(result.pack.sources.map((source) => source.ref)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(NOTE_ID),
        expect.stringContaining(NOTE_ID_2),
      ]),
    );
    expect(JSON.stringify(result.pack.guide)).toContain('重庆三日路线');
    expect(JSON.stringify(result.pack.guide)).toContain('重庆美食清单');
    expect(clientGetNote).not.toHaveBeenCalled();
    const catalog = await service.libraryCatalog();
    expect(catalog.totalNotes).toBe(2);
  });

  it('importLibraryLink 通过链接读取笔记并追加到素材库', async () => {
    const freshId = '64a1b2c3d4e5f60718293a4f';
    const fresh = makeNote({ noteId: freshId, title: '链接收藏的笔记' });
    const clientGetNote = vi.fn(async () => fresh);
    const client = {
      getNote: clientGetNote,
      search: vi.fn(),
      verifySession: vi.fn(),
    } as unknown as XhsApiClient;
    const session = {
      getCookie: () => TEST_COOKIE,
      status: () => ({
        configured: true,
        hasA1: true,
        hasWebSession: true,
        source: 'file' as const,
        updatedAt: null,
      }),
    } as unknown as SessionStore;
    const drafts = {
      save: async () => {},
      read: async () => {
        throw new Error('not used');
      },
      zip: async () => new Uint8Array(),
      delete: async () => {},
    } as unknown as DraftStore;
    const service = new GuideService({
      config: { ...loadConfig({}), libraryDir: root },
      session,
      client,
      drafts,
      llm: null,
      fetchImpl: (async () => {
        throw new Error('测试不应发起网络请求');
      }) as unknown as typeof fetch,
    });
    const result = await service.importLibraryLink({
      url: `https://www.xiaohongshu.com/explore/${freshId}`,
      category: 'food',
    });
    expect(result).toMatchObject({
      batchId: BATCH_ID,
      noteId: freshId,
      origin: 'manual',
      status: 'added',
    });
    expect(clientGetNote).toHaveBeenCalledTimes(1);
    const catalog = await service.libraryCatalog();
    expect(catalog.batches[0]!.notes.find((note) => note.noteId === freshId)).toMatchObject({
      title: '链接收藏的笔记',
      origin: 'manual',
      category: ['food'],
    });
    const hidden = await service.setLibraryNoteHidden(BATCH_ID, freshId, true, '测试下架');
    expect(hidden.hidden).toBe(true);
    expect((await service.libraryCatalog()).batches[0]!.notes.map((note) => note.noteId)).not.toContain(freshId);
  });
});
