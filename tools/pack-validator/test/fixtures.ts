import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';

export const VALID_TRIP_ID = 'trip-01J9F2K3M4N5P6Q7R8S9T0ABCD';
export const VALID_IMAGE_PATH = 'images/a.webp';

/** 与 core 测试夹具同构的最小合法包（独立维护，验证 CLI 端到端行为）。 */
export function makeValidPackInput(): Record<string, any> {
  return {
    schemaVersion: 1,
    revision: 1,
    trip: {
      id: VALID_TRIP_ID,
      title: '重庆测试行程',
      startDate: '2026-12-30',
      endDate: '2027-01-02',
      status: 'planning',
    },
    city: {
      adminCode: '500000',
      name: '重庆',
      province: '重庆市',
      center: [106.5516, 29.563],
    },
    pois: [
      {
        id: 'p-hongyadong',
        name: '洪崖洞',
        cat: 'spot',
        district: '渝中区',
        geo: 'gcj02',
        lng: 106.579,
        lat: 29.563,
        ticket: '免费',
        hours: '全天',
        photo: VALID_IMAGE_PATH,
        tags: ['地标'],
        sourceId: 's1',
      },
    ],
    days: [
      {
        index: 1,
        items: [
          {
            poiId: 'p-hongyadong',
            time: '09:00',
            transit: { mode: 'walk', minutes: 20, note: null, sourceId: 's1' },
          },
        ],
      },
    ],
    foods: [],
    guide: [{ section: '出行准备', blocks: [{ type: 'text', content: '带好身份证。' }] }],
    sources: [
      {
        id: 's1',
        type: 'screenshot',
        ref: '测试来源',
        author: null,
        capturedAt: '2026-12-30',
        files: [VALID_IMAGE_PATH],
      },
    ],
    meta: { generatedBy: 'pc-ai', generatedAt: '2026-12-30', license: 'self-use' },
  };
}

export async function writePackDir(root: string, files: Record<string, string | Uint8Array>): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(root, ...relativePath.split('/'));
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content);
  }
}

export async function writeZipFile(root: string, name: string, files: Record<string, string | Uint8Array>): Promise<string> {
  const tree: Record<string, Uint8Array> = {};
  for (const [relativePath, content] of Object.entries(files)) {
    tree[relativePath] = typeof content === 'string' ? strToU8(content) : content;
  }
  const target = path.join(root, name);
  await writeFile(target, zipSync(tree, { level: 0 }));
  return target;
}

export function validPackFiles(): Record<string, string | Uint8Array> {
  return {
    'pack.json': JSON.stringify(makeValidPackInput()),
    [VALID_IMAGE_PATH]: new Uint8Array([0, 1, 2, 3]),
  };
}
