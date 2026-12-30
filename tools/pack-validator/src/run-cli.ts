import { readFileSync } from 'node:fs';
import { hasCityAdminCode } from '@lvyou/core';
import { formatReport } from './report.js';
import { validatePackPath } from './validate-pack.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export const HELP_TEXT = [
  'validate-pack — Trip Pack v1 校验器',
  '',
  '用法：',
  '  validate-pack <包目录 | .lvpack/.zip 文件 | pack.json> [--json]',
  '',
  '说明：',
  '  - 目录：只允许根级 pack.json 与 images/<文件名>.webp|png|jpg|jpeg',
  '  - zip：只读校验、不落盘；拒绝路径穿越、绝对路径、符号链接、重名条目',
  '  - 限制：总大小 <= 50MB，文件数 <= 300，单图 <= 10MB，pack.json <= 5MB',
  '  - --json：输出机器可读报告（ok / target / kind / issues / summary）',
  '',
  '退出码：',
  '  0 校验通过（可能有警告）',
  '  1 校验未通过（存在错误）',
  '  2 用法错误或校验器内部错误',
  '',
  '示例：',
  '  validate-pack pack/chongqing-2026-12-30',
  '  validate-pack pack/chongqing-2026-12-30.lvpack --json',
].join('\n');

function readVersion(): string {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && typeof parsed.version === 'string') {
      return parsed.version;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** CLI 主逻辑（与进程解耦，便于单测注入输出流与检查退出码）。 */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let json = false;
  let target: string | undefined;

  for (const arg of argv) {
    if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      io.stdout(`${HELP_TEXT}\n`);
      return 0;
    } else if (arg === '--version' || arg === '-v') {
      io.stdout(`${readVersion()}\n`);
      return 0;
    } else if (arg.startsWith('-')) {
      io.stderr(`未知选项：${arg}\n\n${HELP_TEXT}\n`);
      return 2;
    } else if (target === undefined) {
      target = arg;
    } else {
      io.stderr(`只能指定一个包路径，多余参数：${arg}\n\n${HELP_TEXT}\n`);
      return 2;
    }
  }

  if (target === undefined) {
    io.stderr(`缺少包路径。\n\n${HELP_TEXT}\n`);
    return 2;
  }

  const report = await validatePackPath(target, { cityExists: hasCityAdminCode });
  if (json) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout(`${formatReport(report)}\n`);
  }
  return report.ok ? 0 : 1;
}
