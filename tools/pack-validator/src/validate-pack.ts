import { stat } from 'node:fs/promises';
import path from 'node:path';
import { validateTripPack } from '@lvyou/core';
import { loadDirectory } from './load-directory.js';
import { loadZip } from './load-zip.js';
import { issue } from './types.js';
import type { LoadedInput, PackIssue, PackValidationReport } from './types.js';

export interface ValidatePackPathOptions {
  /** 城市字典查询；T05 交付后由 CLI 注入。当前未提供时 core 给出 CITY_CHECK_SKIPPED 警告。 */
  cityExists?: (adminCode: string) => boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 校验一个 Trip Pack：目录、.lvpack/.zip，或 pack.json（校验其所在目录）。
 * 校验顺序与架构设计 §6 一致：文件结构 → JSON 解析 → zod → 版本 → 引用/坐标/图片/业务规则。
 */
export async function validatePackPath(target: string, options: ValidatePackPathOptions = {}): Promise<PackValidationReport> {
  const abs = path.resolve(target);

  let stats;
  try {
    stats = await stat(abs);
  } catch (error) {
    return {
      ok: false,
      target: abs,
      issues: [issue('error', 'PATH_NOT_FOUND', abs, `路径不存在或不可访问：${errorMessage(error)}`)],
    };
  }

  let input: LoadedInput;
  if (stats.isDirectory()) {
    input = await loadDirectory(abs);
  } else if (stats.isFile()) {
    input = path.basename(abs).toLowerCase() === 'pack.json' ? await loadDirectory(path.dirname(abs)) : await loadZip(abs);
  } else {
    return {
      ok: false,
      target: abs,
      issues: [issue('error', 'PATH_NOT_FOUND', abs, '目标既不是目录也不是文件')],
    };
  }

  const issues: PackIssue[] = [...input.issues];
  const kind = input.kind;

  if (input.packJson === null) {
    return { ok: false, target: abs, kind, issues };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.packJson);
  } catch (error) {
    issues.push(issue('error', 'PACK_JSON_INVALID', 'pack.json', `pack.json 不是合法 JSON：${errorMessage(error)}`));
    return { ok: false, target: abs, kind, issues };
  }

  const result = validateTripPack(parsed, {
    imageExists: (imagePath) => input.imageFiles.has(imagePath),
    ...(options.cityExists ? { cityExists: options.cityExists } : {}),
  });
  issues.push(...result.issues);

  return {
    ok: !issues.some((item) => item.severity === 'error'),
    target: abs,
    kind,
    issues,
    ...(result.summary ? { summary: result.summary } : {}),
  };
}
