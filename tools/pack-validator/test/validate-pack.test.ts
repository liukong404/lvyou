import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PACK_LIMITS } from '@lvyou/core';
import { validatePackPath } from '../src/validate-pack.js';
import { makeValidPackInput, validPackFiles, writePackDir, writeZipFile } from './fixtures.js';

const tempRoots: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lvpack-test-'));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const cityExists = (): boolean => true;

describe('validatePackPath — 目录与 zip 的正常路径', () => {
  it('校验合法目录并返回摘要', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const report = await validatePackPath(dir, { cityExists });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.kind).toBe('directory');
    expect(report.summary?.city).toBe('重庆');
    expect(report.summary?.counts.pois).toBe(1);
    expect(report.summary?.counts.referencedImages).toBe(1);
  });

  it('传入 pack.json 时校验其所在目录', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const report = await validatePackPath(path.join(dir, 'pack.json'), { cityExists });
    expect(report.ok).toBe(true);
    expect(report.kind).toBe('directory');
  });

  it('校验合法 .lvpack（zip）', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'sample.lvpack', validPackFiles());
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.kind).toBe('zip');
    expect(report.summary?.title).toBe('重庆测试行程');
  });

  it('接受带 BOM 的 pack.json', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, {
      ...validPackFiles(),
      'pack.json': `\uFEFF${JSON.stringify(makeValidPackInput())}`,
    });
    const report = await validatePackPath(dir, { cityExists });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('zip 中允许显式的 images/ 目录条目', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'with-dir-entry.zip', {
      'images/': '',
      ...validPackFiles(),
    });
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.ok).toBe(true);
  });

  it('未提供城市字典时给出警告但校验通过', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const report = await validatePackPath(dir);
    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'CITY_CHECK_SKIPPED' }),
    ]);
  });

  it('路径不存在返回 PATH_NOT_FOUND', async () => {
    const dir = await makeTempDir();
    const report = await validatePackPath(path.join(dir, 'nope'));
    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe('PATH_NOT_FOUND');
  });

  it('不是 zip 的文件返回 ZIP_READ_FAILED', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'not-a-zip.zip');
    await writeFile(file, 'this is not a zip');
    const report = await validatePackPath(file, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.some((item) => item.code === 'ZIP_READ_FAILED')).toBe(true);
  });
});

describe('validatePackPath — 目录结构问题', () => {
  it('缺少 pack.json', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, { 'images/a.webp': new Uint8Array([1]) });
    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.map((item) => item.code)).toContain('PACK_JSON_MISSING');
  });

  it('pack.json 不是合法 JSON', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, { 'pack.json': '{ not json', 'images/a.webp': new Uint8Array([1]) });
    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.code).toBe('PACK_JSON_INVALID');
    expect(report.summary).toBeUndefined();
  });

  it('多余文件、多余目录都会被拒绝', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, { ...validPackFiles(), 'README.md': 'x', 'other/file.txt': 'x' });
    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    const unexpected = report.issues.filter((item) => item.code === 'PACK_FILE_UNEXPECTED');
    expect(unexpected.map((item) => item.path).sort()).toEqual(['README.md', 'other']);
  });

  it('images/ 下不允许子目录、错误扩展名与非 ASCII 文件名', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, {
      ...validPackFiles(),
      'images/sub/b.webp': new Uint8Array([1]),
      'images/c.gif': new Uint8Array([1]),
      'images/洪崖洞.webp': new Uint8Array([1]),
    });
    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    const unexpected = report.issues.filter((item) => item.code === 'PACK_FILE_UNEXPECTED').map((item) => item.path);
    expect(unexpected).toContain('images/sub');
    expect(unexpected).toContain('images/c.gif');
    expect(unexpected).toContain('images/洪崖洞.webp');
  });

  it('引用的图片缺失时由 core 报告 IMAGE_MISSING', async () => {
    const dir = await makeTempDir();
    const files = validPackFiles();
    delete files['images/a.webp'];
    await writePackDir(dir, files);
    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    const missing = report.issues.filter((item) => item.code === 'IMAGE_MISSING');
    expect(missing.map((item) => item.path)).toEqual(['pois[0].photo', 'sources[0].files[0]']);
  });
});

describe('validatePackPath — 体积与数量限制', () => {
  it('单张图片超过 10MB 被拒绝', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const big = Buffer.alloc(PACK_LIMITS.maxSingleFileBytes + 1);
    await writeFile(path.join(dir, 'images', 'big.webp'), big);

    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    const limit = report.issues.find((item) => item.code === 'PACK_LIMIT_EXCEEDED');
    expect(limit?.path).toBe('images/big.webp');
  });

  it('文件数超过 300 被拒绝', async () => {
    const dir = await makeTempDir();
    const files = validPackFiles();
    const extra = PACK_LIMITS.maxFileCount; // pack.json + 1 张合法图片 + 300 = 302 > 300
    for (let index = 0; index < extra; index += 1) {
      files[`images/f-${String(index).padStart(3, '0')}.webp`] = new Uint8Array([1]);
    }
    await writePackDir(dir, files);

    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.some((item) => item.code === 'PACK_LIMIT_EXCEEDED' && item.path === '.')).toBe(true);
  });

  it('pack.json 超过 5MB 被拒绝', async () => {
    const dir = await makeTempDir();
    const files = validPackFiles();
    const padding = ' '.repeat(PACK_LIMITS.maxPackJsonBytes);
    files['pack.json'] = `${JSON.stringify(makeValidPackInput())}${padding}`;
    await writePackDir(dir, files);

    const report = await validatePackPath(dir, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.some((item) => item.code === 'PACK_LIMIT_EXCEEDED' && item.path === 'pack.json')).toBe(true);
    expect(report.summary).toBeUndefined();
  });
});

describe('validatePackPath — zip 安全', () => {
  it.each([
    ['../evil.txt', '父目录穿越'],
    ['images/../../evil.txt', '深层穿越'],
    ['/etc/passwd', '绝对路径'],
    ['C:/Windows/win.ini', '盘符路径'],
    ['images\\a.webp', '反斜杠'],
  ])('拒绝不安全条目 %s（%s）', async (entryName) => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'evil.zip', {
      ...validPackFiles(),
      [entryName]: 'evil',
    });
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.ok).toBe(false);
    const unsafe = report.issues.find((item) => item.code === 'ZIP_UNSAFE_ENTRY');
    expect(unsafe, JSON.stringify(report.issues)).toBeDefined();
    expect(unsafe?.severity).toBe('error');
  });

  it('zip 内多余文件与非图片被拒绝', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'extra.zip', {
      ...validPackFiles(),
      'README.md': '# hi',
      'images/c.gif': 'x',
    });
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.ok).toBe(false);
    const unexpected = report.issues.filter((item) => item.code === 'PACK_FILE_UNEXPECTED').map((item) => item.path);
    expect(unexpected).toEqual(expect.arrayContaining(['README.md', 'images/c.gif']));
  });

  it('zip 内缺少 pack.json', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'no-pack.zip', { 'images/a.webp': new Uint8Array([1]) });
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.map((item) => item.code)).toContain('PACK_JSON_MISSING');
  });

  it('zip 内的图片同样受单文件大小限制', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'big.zip', {
      ...validPackFiles(),
      'images/big.webp': new Uint8Array(PACK_LIMITS.maxSingleFileBytes + 1),
    });
    const report = await validatePackPath(zipPath, { cityExists });
    expect(report.ok).toBe(false);
    expect(report.issues.some((item) => item.code === 'PACK_LIMIT_EXCEEDED' && item.path === 'images/big.webp')).toBe(true);
  }, 30_000);
});
