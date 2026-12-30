import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCli } from '../src/run-cli.js';
import { makeValidPackInput, validPackFiles, writePackDir, writeZipFile } from './fixtures.js';

const tempRoots: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lvpack-cli-'));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Capture {
  stdout: string;
  stderr: string;
  io: { stdout: (text: string) => void; stderr: (text: string) => void };
}

function capture(): Capture {
  const state: Capture = {
    stdout: '',
    stderr: '',
    io: {
      stdout: (text) => {
        state.stdout += text;
      },
      stderr: (text) => {
        state.stderr += text;
      },
    },
  };
  return state;
}

describe('runCli — 用法与退出码', () => {
  it('--help 输出用法并返回 0', async () => {
    const out = capture();
    expect(await runCli(['--help'], out.io)).toBe(0);
    expect(out.stdout).toContain('validate-pack');
    expect(out.stdout).toContain('--json');
    expect(out.stderr).toBe('');
  });

  it('--version 输出版本号并返回 0', async () => {
    const out = capture();
    expect(await runCli(['--version'], out.io)).toBe(0);
    expect(out.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('缺少路径返回 2，输出到 stderr', async () => {
    const out = capture();
    expect(await runCli([], out.io)).toBe(2);
    expect(out.stderr).toContain('缺少包路径');
    expect(out.stdout).toBe('');
  });

  it('未知选项与多余参数返回 2', async () => {
    const opt = capture();
    expect(await runCli(['--nope', 'x'], opt.io)).toBe(2);
    expect(opt.stderr).toContain('未知选项');

    const extra = capture();
    expect(await runCli(['a', 'b'], extra.io)).toBe(2);
    expect(extra.stderr).toContain('只能指定一个包路径');
  });

  it('路径不存在时退出码为 1，报告 PATH_NOT_FOUND', async () => {
    const dir = await makeTempDir();
    const out = capture();
    const code = await runCli([path.join(dir, 'missing.lvpack')], out.io);
    expect(code).toBe(1);
    expect(out.stdout).toContain('未通过');
    expect(out.stdout).toContain('PATH_NOT_FOUND');
  });
});

describe('runCli — 通过时的输出', () => {
  it('文本报告包含摘要、警告计数与 0 个错误', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const out = capture();
    const code = await runCli([dir], out.io);
    expect(code).toBe(0);
    expect(out.stdout).toContain('校验：通过');
    expect(out.stdout).toContain('城市：重庆（重庆市，500000）');
    expect(out.stdout).toContain('行程：重庆测试行程');
    expect(out.stdout).toContain('0 个错误');
    expect(out.stdout).not.toContain('CITY_CHECK_SKIPPED');
    expect(out.stderr).toBe('');
  });

  it('--json 输出机器可读报告，退出码为 0', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'sample.lvpack', validPackFiles());
    const out = capture();
    const code = await runCli([zipPath, '--json'], out.io);
    expect(code).toBe(0);
    const report = JSON.parse(out.stdout) as { ok: boolean; kind: string; summary: { city: string }; issues: { code: string }[] };
    expect(report.ok).toBe(true);
    expect(report.kind).toBe('zip');
    expect(report.summary.city).toBe('重庆');
    expect(report.issues.some((item) => item.code === 'CITY_CHECK_SKIPPED')).toBe(false);
  });

  it('支持 --json 出现在路径之前', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, validPackFiles());
    const out = capture();
    expect(await runCli(['--json', dir], out.io)).toBe(0);
    expect(() => JSON.parse(out.stdout)).not.toThrow();
  });
});

describe('runCli — 失败时的输出', () => {
  it('字段错误时退出码为 1，文本与 JSON 都包含可读问题', async () => {
    const dir = await makeTempDir();
    const input = makeValidPackInput();
    input.trip.endDate = '2026-12-01';
    input.pois[0].sourceId = 's-missing';
    await writePackDir(dir, {
      'pack.json': JSON.stringify(input),
      'images/a.webp': new Uint8Array([1]),
    });

    const text = capture();
    expect(await runCli([dir], text.io)).toBe(1);
    expect(text.stdout).toContain('校验：未通过');
    expect(text.stdout).toContain('DATE_RANGE_INVALID');
    expect(text.stdout).toContain('POI_SOURCE_MISSING');
    expect(text.stdout).toContain('[错误]');

    const json = capture();
    expect(await runCli(['--json', dir], json.io)).toBe(1);
    const report = JSON.parse(json.stdout) as { ok: boolean; issues: { code: string; severity: string }[] };
    expect(report.ok).toBe(false);
    expect(report.issues.some((item) => item.code === 'DATE_RANGE_INVALID' && item.severity === 'error')).toBe(true);
  });

  it('JSON 解析失败时退出码为 1', async () => {
    const dir = await makeTempDir();
    await writePackDir(dir, { 'pack.json': '{', 'images/a.webp': new Uint8Array([1]) });
    const out = capture();
    expect(await runCli([dir], out.io)).toBe(1);
    expect(out.stdout).toContain('PACK_JSON_INVALID');
  });

  it('zip 被篡改/损坏时退出码为 1 且不会崩溃', async () => {
    const dir = await makeTempDir();
    const zipPath = await writeZipFile(dir, 'sample.lvpack', validPackFiles());
    const { readFile, writeFile } = await import('node:fs/promises');
    const bytes = await readFile(zipPath);
    // 破坏第一个本地文件头的部分内容，模拟损坏文件
    bytes.writeUInt8(bytes.readUInt8(0) ^ 0xff, 0);
    await writeFile(zipPath, bytes);

    const out = capture();
    const code = await runCli([zipPath], out.io);
    expect(code).toBe(1);
    expect(out.stdout).toContain('未通过');
    expect(out.stderr).toBe('');
  });
});
