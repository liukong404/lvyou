import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GuideError } from './errors.js';
import type { XhsNote, XhsStats } from './types.js';

const NOTE_ID_RE = /^[0-9a-f]{24}$/i;
const BATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const LIBRARY_CATEGORIES = ['route', 'spot', 'food', 'planning'] as const;

export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];
export type LibraryNoteOrigin = 'formal' | 'manual';
export type LibraryImportStatus = 'added' | 'already-formal' | 'already-manual' | 'restored';

interface LibraryManifestEntry {
  noteId: string;
  file?: string;
  primaryCategory?: string;
  title?: string;
}

interface LibraryManifest {
  batchId?: string;
  city?: { name?: string; adminCode?: string } | null;
  collectedAt?: string;
  notes?: LibraryManifestEntry[];
}

interface ManualEntry {
  noteId: string;
  category: string[];
  title: string;
  author: string;
  url: string;
  addedAt: string;
}

interface ManualFile {
  schemaVersion?: number;
  notes?: ManualEntry[];
}

interface HiddenEntry {
  noteId: string;
  hiddenAt: string;
  reason: string | null;
}

interface HiddenFile {
  schemaVersion?: number;
  hidden?: HiddenEntry[];
}

interface RawFile {
  capturedAt?: string;
  capturedVia?: string;
  note?: unknown;
}

export interface LibraryNoteSummary {
  batchId: string;
  noteId: string;
  title: string;
  author: string;
  category: string[];
  tags: string[];
  stats: XhsStats;
  publishedAt: string | null;
  url: string;
  origin: LibraryNoteOrigin;
  summary: string | null;
}

export interface LibraryBatch {
  batchId: string;
  city: { name: string; adminCode: string } | null;
  collectedAt: string | null;
  counts: { total: number; route: number; spot: number; food: number; planning: number };
  notes: LibraryNoteSummary[];
}

export interface LibraryCatalog {
  batches: LibraryBatch[];
  totalNotes: number;
  warnings: string[];
}

export interface LibraryImportResult {
  batchId: string;
  noteId: string;
  title: string;
  origin: LibraryNoteOrigin;
  status: LibraryImportStatus;
  rawFile: string;
}

export interface LibraryHideResult {
  batchId: string;
  noteId: string;
  hidden: boolean;
  origin: LibraryNoteOrigin;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateNoteId(noteId: string): string {
  const value = noteId.trim();
  if (!NOTE_ID_RE.test(value)) throw new GuideError('BAD_REQUEST', 'noteId 必须是 24 位十六进制笔记 ID');
  return value.toLowerCase();
}

function validateBatchId(batchId: string): string {
  const value = batchId.trim();
  if (!BATCH_ID_RE.test(value)) throw new GuideError('BAD_REQUEST', 'batchId 格式不正确');
  return value;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(file, { force: true });
    try {
      await rename(temporary, file);
    } catch {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}

function batchDirectory(root: string, batchId: string): string {
  const safeBatchId = validateBatchId(batchId);
  const resolvedRoot = path.resolve(root);
  const directory = path.resolve(resolvedRoot, safeBatchId);
  if (path.dirname(directory) !== resolvedRoot) throw new GuideError('BAD_REQUEST', 'batchId 不能指向素材库目录之外');
  return directory;
}

function noteFileInside(directory: string, relativeFile: string): string | null {
  if (!relativeFile || path.isAbsolute(relativeFile)) return null;
  const resolved = path.resolve(directory, relativeFile);
  if (path.dirname(resolved) !== path.resolve(directory, 'notes')) return null;
  return resolved;
}

async function loadManifest(root: string, batchId: string): Promise<{ directory: string; manifest: LibraryManifest }> {
  const directory = batchDirectory(root, batchId);
  const manifest = await readJson<LibraryManifest>(path.join(directory, 'manifest.json'));
  if (!manifest || manifest.batchId !== batchId) {
    throw new GuideError('NOT_FOUND', `没有找到素材批次 ${batchId}，或批次索引无法读取`);
  }
  return { directory, manifest };
}

async function readHidden(directory: string): Promise<HiddenFile> {
  const file = await readJson<HiddenFile>(path.join(directory, 'hidden.json'));
  return {
    schemaVersion: 1,
    hidden: Array.isArray(file?.hidden)
      ? file.hidden.filter(
          (entry): entry is HiddenEntry =>
            isRecord(entry) && typeof entry.noteId === 'string' && NOTE_ID_RE.test(entry.noteId),
        )
      : [],
  };
}

async function readManual(directory: string): Promise<ManualFile> {
  const file = await readJson<ManualFile>(path.join(directory, 'manual.json'));
  return {
    schemaVersion: 1,
    notes: Array.isArray(file?.notes)
      ? file.notes.filter(
          (entry): entry is ManualEntry =>
            isRecord(entry) &&
            typeof entry.noteId === 'string' &&
            NOTE_ID_RE.test(entry.noteId) &&
            typeof entry.title === 'string',
        )
      : [],
  };
}

async function readRawNote(directory: string, noteId: string): Promise<XhsNote> {
  const file = await readJson<RawFile>(path.join(directory, 'candidates', 'raw', `${noteId}.json`));
  if (!file || !isRecord(file.note)) throw new GuideError('NOT_FOUND', '素材原始文件不存在或无法读取');
  const note = file.note as Partial<XhsNote>;
  if (
    typeof note.noteId !== 'string' ||
    note.noteId.toLowerCase() !== noteId.toLowerCase() ||
    typeof note.title !== 'string' ||
    typeof note.desc !== 'string'
  ) {
    throw new GuideError('PARSE_FAILED', '素材原始文件字段不完整');
  }
  return note as XhsNote;
}

async function readSummary(directory: string, manifestEntry: LibraryManifestEntry, noteId: string): Promise<string | null> {
  const relative = manifestEntry.file ?? `notes/${noteId}.json`;
  const file = noteFileInside(directory, relative);
  if (!file) return null;
  const note = await readJson<{ summary?: unknown }>(file);
  return typeof note?.summary === 'string' ? note.summary : null;
}

function normalizeCategories(input: unknown): string[] {
  const values = typeof input === 'string' ? [input] : Array.isArray(input) ? input : [];
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const category = value.trim();
    if (!LIBRARY_CATEGORIES.includes(category as LibraryCategory)) {
      throw new GuideError('BAD_REQUEST', `素材分类只能是 ${LIBRARY_CATEGORIES.join(' / ')}`);
    }
    if (!result.includes(category)) result.push(category);
  }
  return result;
}

function categoryList(entry: LibraryManifestEntry, manual: ManualEntry | undefined): string[] {
  if (manual) return manual.category.filter((category) => LIBRARY_CATEGORIES.includes(category as LibraryCategory));
  const primary = entry.primaryCategory;
  return primary && LIBRARY_CATEGORIES.includes(primary as LibraryCategory) ? [primary] : [];
}

function toSummary(
  batchId: string,
  note: XhsNote,
  entry: LibraryManifestEntry,
  manual: ManualEntry | undefined,
  origin: LibraryNoteOrigin,
  summary: string | null,
): LibraryNoteSummary {
  const stats: Record<string, unknown> = isRecord(note.stats) ? note.stats : {};
  return {
    batchId,
    noteId: note.noteId,
    title: typeof entry.title === 'string' && entry.title ? entry.title : note.title,
    author: typeof manual?.author === 'string' && manual.author ? manual.author : note.author?.name ?? '',
    category: categoryList(entry, manual),
    tags: Array.isArray(note.tags) ? note.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    stats: {
      liked: typeof stats.liked === 'number' ? stats.liked : 0,
      collected: typeof stats.collected === 'number' ? stats.collected : 0,
      commented: typeof stats.commented === 'number' ? stats.commented : 0,
      shared: typeof stats.shared === 'number' ? stats.shared : 0,
    },
    publishedAt: typeof note.publishedAt === 'string' ? note.publishedAt : null,
    url: typeof manual?.url === 'string' && manual.url ? manual.url : typeof note.url === 'string' ? note.url : '',
    origin,
    summary,
  };
}

export async function listLibrary(root: string): Promise<LibraryCatalog> {
  const warnings: string[] = [];
  const batches: LibraryBatch[] = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return { batches, totalNotes: 0, warnings: ['素材库目录不存在或无法读取。'] };
  }
  const batchIds = entries
    .filter((entry) => entry.isDirectory() && BATCH_ID_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const batchId of batchIds) {
    let directory: string;
    let manifest: LibraryManifest;
    try {
      ({ directory, manifest } = await loadManifest(root, batchId));
    } catch {
      continue;
    }
    const hidden = new Set((await readHidden(directory)).hidden?.map((entry) => entry.noteId.toLowerCase()) ?? []);
    const manual = await readManual(directory);
    const formalIds = new Set<string>();
    const notes: LibraryNoteSummary[] = [];
    for (const entry of manifest.notes ?? []) {
      if (!entry || typeof entry.noteId !== 'string' || !NOTE_ID_RE.test(entry.noteId)) continue;
      const noteId = entry.noteId.toLowerCase();
      formalIds.add(noteId);
      if (hidden.has(noteId)) continue;
      try {
        const note = await readRawNote(directory, noteId);
        notes.push(toSummary(batchId, note, entry, undefined, 'formal', await readSummary(directory, entry, noteId)));
      } catch {
        warnings.push(`批次 ${batchId} 的正式素材 ${noteId} 原始文件缺失或无法读取，已跳过。`);
      }
    }
    for (const entry of manual.notes ?? []) {
      const noteId = entry.noteId.toLowerCase();
      if (formalIds.has(noteId) || hidden.has(noteId)) continue;
      try {
        const note = await readRawNote(directory, noteId);
        notes.push(toSummary(batchId, note, { noteId }, entry, 'manual', null));
      } catch {
        warnings.push(`批次 ${batchId} 的手动素材 ${noteId} 原始文件缺失或无法读取，已跳过。`);
      }
    }
    const counts = { total: notes.length, route: 0, spot: 0, food: 0, planning: 0 };
    for (const note of notes) {
      const primary = note.category[0];
      if (primary && primary in counts) counts[primary as LibraryCategory] += 1;
    }
    batches.push({
      batchId,
      city:
        manifest.city && typeof manifest.city.name === 'string' && typeof manifest.city.adminCode === 'string'
          ? { name: manifest.city.name, adminCode: manifest.city.adminCode }
          : null,
      collectedAt: typeof manifest.collectedAt === 'string' ? manifest.collectedAt : null,
      counts,
      notes,
    });
  }
  return { batches, totalNotes: batches.reduce((total, batch) => total + batch.notes.length, 0), warnings };
}

export async function readLibraryNote(root: string, batchId: string | undefined, noteIdInput: string): Promise<XhsNote> {
  const noteId = validateNoteId(noteIdInput);
  const batch = batchId ? validateBatchId(batchId) : await onlyBatchId(root);
  const { directory, manifest } = await loadManifest(root, batch);
  const hidden = new Set((await readHidden(directory)).hidden?.map((entry) => entry.noteId.toLowerCase()) ?? []);
  if (hidden.has(noteId)) throw new GuideError('NOT_FOUND', '该素材已从素材库下架，原始数据仍保留在批次中。');
  const formal = (manifest.notes ?? []).some((entry) => entry.noteId?.toLowerCase() === noteId);
  const manual = (await readManual(directory)).notes ?? [];
  const manualEntry = manual.find((entry) => entry.noteId.toLowerCase() === noteId);
  if (!formal && !manualEntry) throw new GuideError('NOT_FOUND', '该笔记不在本地素材库中');
  return readRawNote(directory, noteId);
}

async function onlyBatchId(root: string): Promise<string> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    throw new GuideError('NOT_FOUND', '素材库目录不存在或无法读取');
  }
  const candidates = entries.filter((entry) => entry.isDirectory() && BATCH_ID_RE.test(entry.name));
  if (candidates.length === 0) throw new GuideError('NOT_FOUND', '还没有可用的本地素材批次');
  if (candidates.length > 1) throw new GuideError('BAD_REQUEST', '存在多个素材批次，请指定 batchId');
  return candidates[0]!.name;
}

function validateIncomingNote(note: XhsNote): XhsNote {
  if (!note || typeof note !== 'object') throw new GuideError('BAD_REQUEST', '笔记数据无效');
  const noteId = validateNoteId(String(note.noteId ?? ''));
  if (typeof note.title !== 'string' || typeof note.desc !== 'string') {
    throw new GuideError('BAD_REQUEST', '笔记缺少标题或正文，不能加入素材库');
  }
  return { ...note, noteId };
}

export async function importLibraryNote(
  root: string,
  noteInput: XhsNote,
  options: { batchId?: string; category?: string[] | string } = {},
): Promise<LibraryImportResult> {
  const note = validateIncomingNote(noteInput);
  const batch = options.batchId ? validateBatchId(options.batchId) : await onlyBatchId(root);
  const { directory, manifest } = await loadManifest(root, batch);
  const category = normalizeCategories(options.category);
  const hiddenFile = await readHidden(directory);
  const hidden = hiddenFile.hidden ?? [];
  const wasHidden = hidden.some((entry) => entry.noteId.toLowerCase() === note.noteId);
  const formal = (manifest.notes ?? []).some((entry) => entry.noteId?.toLowerCase() === note.noteId);
  const manualFile = await readManual(directory);
  const manualEntry = (manualFile.notes ?? []).find((entry) => entry.noteId.toLowerCase() === note.noteId);
  const rawRelative = `candidates/raw/${note.noteId}.json`;
  const rawPath = path.join(directory, 'candidates', 'raw', `${note.noteId}.json`);
  let rawExists = true;
  try {
    await readFile(rawPath, 'utf8');
  } catch {
    rawExists = false;
  }
  if (!rawExists) {
    await writeJsonAtomic(rawPath, {
      capturedAt: new Date().toISOString(),
      capturedVia: 'manual-import',
      note,
    });
  }
  if (wasHidden) {
    hiddenFile.hidden = hidden.filter((entry) => entry.noteId.toLowerCase() !== note.noteId);
    await writeJsonAtomic(path.join(directory, 'hidden.json'), {
      schemaVersion: 1,
      hidden: hiddenFile.hidden,
    });
  }
  if (formal) {
    return {
      batchId: batch,
      noteId: note.noteId,
      title: note.title,
      origin: 'formal',
      status: wasHidden ? 'restored' : 'already-formal',
      rawFile: rawRelative,
    };
  }
  if (manualEntry) {
    return {
      batchId: batch,
      noteId: note.noteId,
      title: manualEntry.title || note.title,
      origin: 'manual',
      status: wasHidden ? 'restored' : 'already-manual',
      rawFile: rawRelative,
    };
  }
  manualFile.notes = [
    ...(manualFile.notes ?? []),
    {
      noteId: note.noteId,
      category,
      title: note.title,
      author: note.author?.name ?? '',
      url: note.url ?? '',
      addedAt: new Date().toISOString(),
    },
  ];
  await writeJsonAtomic(path.join(directory, 'manual.json'), {
    schemaVersion: 1,
    notes: manualFile.notes,
  });
  return {
    batchId: batch,
    noteId: note.noteId,
    title: note.title,
    origin: 'manual',
    status: 'added',
    rawFile: rawRelative,
  };
}

export async function setLibraryNoteHidden(
  root: string,
  batchId: string,
  noteIdInput: string,
  hiddenInput: boolean,
  reason?: string,
): Promise<LibraryHideResult> {
  const noteId = validateNoteId(noteIdInput);
  const batch = validateBatchId(batchId);
  const { directory, manifest } = await loadManifest(root, batch);
  const formal = (manifest.notes ?? []).some((entry) => entry.noteId?.toLowerCase() === noteId);
  const manual = (await readManual(directory)).notes ?? [];
  const manualEntry = manual.find((entry) => entry.noteId.toLowerCase() === noteId);
  if (!formal && !manualEntry) throw new GuideError('NOT_FOUND', '该笔记不在本地素材库中');
  const hiddenFile = await readHidden(directory);
  const hidden = (hiddenFile.hidden ?? []).filter((entry) => entry.noteId.toLowerCase() !== noteId);
  if (hiddenInput) {
    hidden.push({
      noteId,
      hiddenAt: new Date().toISOString(),
      reason: reason?.trim().slice(0, 200) || null,
    });
  }
  await writeJsonAtomic(path.join(directory, 'hidden.json'), { schemaVersion: 1, hidden });
  return { batchId: batch, noteId, hidden: hiddenInput, origin: formal ? 'formal' : 'manual' };
}

export { LIBRARY_CATEGORIES };
