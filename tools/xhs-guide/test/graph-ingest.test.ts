import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createGraphFixture, makeDraft } from './graph-fixture.js';

function runIngest(repoRoot: string, draft: Record<string, unknown>, name = 'draft'): {
  status: number | null;
  payload: Record<string, unknown>;
  stderr: string;
} {
  const file = path.join(repoRoot, '..', `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(draft), 'utf8');
  const result = spawnSync(
    process.execPath,
    [path.join(repoRoot, 'tools', 'graph', 'ingest.mjs'), '--article', file, '--repo', repoRoot],
    { encoding: 'utf8' },
  );
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(result.stdout.slice(result.stdout.indexOf('{'))) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return { status: result.status, payload, stderr: result.stderr };
}

function snapshotRouteCount(fixture: ReturnType<typeof createGraphFixture>): number {
  const file = path.join(fixture.repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json');
  const snapshot = JSON.parse(readFileSync(file, 'utf8')) as { routes?: Record<string, unknown[]> };
  return Object.values(snapshot.routes ?? {}).reduce((sum, routes) => sum + routes.length, 0);
}

describe('graph ingest', () => {
  it('校验收进新文章、合并实体，并重建数据库与 App 快照', () => {
    const fixture = createGraphFixture();
    try {
      const registryBefore = fixture.readRegistry();
      const routesBefore = snapshotRouteCount(fixture);
      const result = runIngest(fixture.repoRoot, makeDraft());
      expect(result.status).toBe(0);
      expect(result.payload).toMatchObject({ ok: true, duplicate: false, articleId: 'test-note-0001', routeCount: 1 });
      const article = fixture.readArticle('test-note-0001');
      expect(article?.article).toMatchObject({
        id: 'test-note-0001',
        noteId: 'test-note-0001',
        sourceType: 'user_link',
        city: '重庆',
      });
      expect((article?.routes as unknown[]).length).toBe(1);
      const registryAfter = fixture.readRegistry();
      expect((registryAfter.entities as unknown[]).length).toBe((registryBefore.entities as unknown[]).length + 1);
      expect((registryAfter.entities as Array<{ id: string }>).filter((entity) => entity.id === 'spot:重庆:测试新景点')).toHaveLength(1);
      expect(snapshotRouteCount(fixture)).toBe(routesBefore + 1);
      const snapshot = JSON.parse(
        readFileSync(path.join(fixture.repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json'), 'utf8'),
      ) as { routes: Record<string, Array<{ articleId: string }>> };
      expect(snapshot.routes['重庆']?.some((route) => route.articleId === 'test-note-0001')).toBe(true);
      expect(result.payload.stats).toMatchObject({ articles: expect.any(Number), routes: expect.any(Number) });
    } finally {
      fixture.cleanup();
    }
  }, 60_000);

  it('同一 noteId 重复投喂时直接返回 duplicate，不再写文件', () => {
    const fixture = createGraphFixture();
    try {
      expect(runIngest(fixture.repoRoot, makeDraft(), 'first').status).toBe(0);
      const registryAfterFirst = fixture.readRegistry().entities as unknown[];
      const second = runIngest(fixture.repoRoot, makeDraft(), 'second');
      expect(second.status).toBe(0);
      expect(second.payload).toMatchObject({ ok: true, duplicate: true, articleId: 'test-note-0001' });
      expect((fixture.readRegistry().entities as unknown[]).length).toBe(registryAfterFirst.length);
    } finally {
      fixture.cleanup();
    }
  }, 60_000);

  it('引用不存在的实体、图片序号或重复 day 时在落盘前拒绝', () => {
    const fixture = createGraphFixture();
    try {
      const registryBefore = readFileSync(path.join(fixture.repoRoot, 'data', 'graph', 'registry.json'), 'utf8');
      const badRef = makeDraft({
        routes: [
          {
            id: 'day1',
            day: 1,
            stops: [{ ref: 'spot:重庆:并不存在', order: 1, evidence: { image: 1 } }],
          },
        ],
      });
      const badRefResult = runIngest(fixture.repoRoot, badRef, 'bad-ref');
      expect(badRefResult.status).toBe(1);
      expect(badRefResult.payload.error).toContain('引用了不存在的实体');

      const badImage = makeDraft({
        claims: [{ ref: 'spot:重庆:测试新景点', field: 'tip', value: 'x', evidence: { image: 9, quote: 'x' } }],
      });
      const badImageResult = runIngest(fixture.repoRoot, badImage, 'bad-image');
      expect(badImageResult.status).toBe(1);
      expect(badImageResult.payload.error).toContain('不存在的图片序号');

      const duplicateDay = makeDraft({
        routes: [
          { id: 'day1', day: 1, stops: [{ ref: 'spot:重庆:洪崖洞', order: 1 }] },
          { id: 'day2', day: 1, stops: [{ ref: 'spot:重庆:解放碑', order: 1 }] },
        ],
      });
      const duplicateDayResult = runIngest(fixture.repoRoot, duplicateDay, 'duplicate-day');
      expect(duplicateDayResult.status).toBe(1);
      expect(duplicateDayResult.payload.error).toContain('day 重复');

      expect(existsSync(path.join(fixture.repoRoot, 'data', 'graph', 'articles', 'test-note-0001.json'))).toBe(false);
      expect(readFileSync(path.join(fixture.repoRoot, 'data', 'graph', 'registry.json'), 'utf8')).toBe(registryBefore);
    } finally {
      fixture.cleanup();
    }
  }, 60_000);

  it('重建/导出失败时恢复事实源与旧快照', () => {
    const fixture = createGraphFixture();
    try {
      const registryBefore = readFileSync(path.join(fixture.repoRoot, 'data', 'graph', 'registry.json'), 'utf8');
      const snapshotBefore = readFileSync(
        path.join(fixture.repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json'),
        'utf8',
      );
      const exportFile = path.join(fixture.repoRoot, 'tools', 'graph', 'export-app.mjs');
      renameSync(exportFile, path.join(fixture.repoRoot, 'tools', 'graph', 'export-app.real.mjs'));
      writeFileSync(
        exportFile,
        [
          "import { existsSync, writeFileSync } from 'node:fs';",
          "import { fileURLToPath } from 'node:url';",
          "const marker = fileURLToPath(new URL('./.fail-once', import.meta.url));",
          'if (!existsSync(marker)) {',
          "  writeFileSync(marker, '1', 'utf8');",
          "  console.error('simulated export failure');",
          '  process.exit(1);',
          '}',
          "await import('./export-app.real.mjs');",
          '',
        ].join('\n'),
        'utf8',
      );
      const result = runIngest(fixture.repoRoot, makeDraft(), 'rollback');
      expect(result.status).toBe(1);
      expect(String(result.payload.error)).toContain('图库重建失败');
      expect(existsSync(path.join(fixture.repoRoot, 'data', 'graph', 'articles', 'test-note-0001.json'))).toBe(false);
      expect(readFileSync(path.join(fixture.repoRoot, 'data', 'graph', 'registry.json'), 'utf8')).toBe(registryBefore);
      const snapshotAfter = JSON.parse(
        readFileSync(path.join(fixture.repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json'), 'utf8'),
      ) as Record<string, unknown>;
      const before = JSON.parse(snapshotBefore) as Record<string, unknown>;
      delete snapshotAfter.generatedAt;
      delete before.generatedAt;
      expect(snapshotAfter).toEqual(before);
    } finally {
      fixture.cleanup();
    }
  }, 60_000);
});
