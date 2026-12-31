import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface GraphFixture {
  repoRoot: string;
  dataDir: string;
  cleanup(): void;
  readRegistry(): Record<string, unknown>;
  readArticle(id: string): Record<string, unknown> | null;
}

/** 复制一份真实图库与工具脚本到临时目录，所有写操作都只落在临时副本里。 */
export function createGraphFixture(): GraphFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'lvyou-graph-test-'));
  cpSync(path.join(repoRoot, 'tools', 'graph'), path.join(root, 'tools', 'graph'), { recursive: true });
  cpSync(path.join(repoRoot, 'data', 'graph'), path.join(root, 'data', 'graph'), { recursive: true });
  const snapshot = path.join(repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json');
  const target = path.join(root, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json');
  mkdirSync(path.dirname(target), { recursive: true });
  if (existsSync(snapshot)) cpSync(snapshot, target);
  const dataDir = path.join(root, 'gateway-data');
  mkdirSync(dataDir, { recursive: true });
  return {
    repoRoot: root,
    dataDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
    readRegistry: () => JSON.parse(readFileSync(path.join(root, 'data', 'graph', 'registry.json'), 'utf8')) as Record<string, unknown>,
    readArticle: (id: string) => {
      const file = path.join(root, 'data', 'graph', 'articles', `${id}.json`);
      return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
    },
  };
}

export function makeDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    article: {
      id: 'test-note-0001',
      sourceType: 'user_link',
      title: '重庆测试攻略',
      city: '重庆',
      noteId: 'test-note-0001',
      url: 'https://www.xiaohongshu.com/explore/test-note-0001',
      author: '测试作者',
      publishedAt: null,
      capturedAt: '2026-12-31',
      stats: { liked: 1, collected: 2, commented: 0, shared: 0 },
    },
    images: [{ index: 1, label: '路线图', text: '解放碑步行到洪崖洞。' }],
    entities: [
      {
        id: 'spot:重庆:测试新景点',
        type: 'spot',
        name: '测试新景点',
        city: '重庆',
        district: 'district:重庆:渝中区',
        kinds: ['landmark'],
      },
    ],
    hierarchy: [],
    routes: [
      {
        id: 'day1',
        day: 1,
        name: 'Day1 测试路线',
        stops: [
          { ref: 'area:重庆:解放碑', order: 1, evidence: { image: 1, quote: '解放碑' } },
          {
            ref: 'spot:重庆:测试新景点',
            order: 2,
            transit: { mode: 'walk', minutes: 10 },
            evidence: { image: 1, quote: '步行到测试新景点' },
          },
          { ref: 'spot:重庆:洪崖洞', order: 3, transit: { mode: 'walk', minutes: 15 } },
        ],
      },
    ],
    recommendations: [
      {
        ref: 'food:重庆:李思思小院火锅@解放碑鲁祖庙店',
        dayPanel: 1,
        note: '原文推荐',
        evidence: { image: 1, quote: '解放碑吃火锅' },
      },
    ],
    relations: [
      {
        src: 'spot:重庆:测试新景点',
        dst: 'spot:重庆:洪崖洞',
        type: 'VIEWPOINT_OF',
        evidence: { image: 1, quote: '可远看洪崖洞' },
      },
    ],
    claims: [
      {
        ref: 'spot:重庆:测试新景点',
        field: 'tip',
        value: '原文提到的看点',
        evidence: { image: 1, quote: '看点原文' },
      },
    ],
    ...overrides,
  };
}

export function replaceText(file: string, from: string, to: string): void {
  const content = readFileSync(file, 'utf8');
  if (!content.includes(from)) throw new Error(`未在 ${file} 找到待替换文本`);
  writeFileSync(file, content.replace(from, to), 'utf8');
}
