import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PACK_LIMITS, isValidImagePath } from '@lvyou/core';
import { issue, stripBom } from './types.js';
import type { LoadedInput, PackIssue } from './types.js';

const packJson = 'pack.json';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 从磁盘目录读取一个 Trip Pack。
 *
 * 约束（与 zip 模式一致）：
 * - 只允许根级 pack.json 与 images/<filename>.webp|png|jpg|jpeg；
 * - 禁止符号链接、子目录、多余文件；
 * - 总大小 ≤ 50MB、文件数 ≤ 300、单图 ≤ 10MB、pack.json ≤ 5MB。
 */
export async function loadDirectory(dir: string): Promise<LoadedInput> {
  const issues: PackIssue[] = [];
  const imageFiles = new Set<string>();
  let packJsonText: string | null = null;
  let hasPackJson = false;
  let fileCount = 0;
  let totalBytes = 0;
  let countReported = false;
  let totalReported = false;

  const walk = async (absDir: string, relDir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(absDir, { withFileTypes: true });
    } catch (error) {
      issues.push(issue('error', 'DIR_READ_FAILED', relDir === '' ? '.' : relDir, `无法读取目录：${errorMessage(error)}`));
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const abs = path.join(absDir, entry.name);
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;

      if (entry.isSymbolicLink()) {
        issues.push(issue('error', 'PACK_SYMLINK_REJECTED', rel, '包内不允许符号链接'));
        continue;
      }

      if (entry.isDirectory()) {
        if (rel === 'images') {
          await walk(abs, 'images');
        } else {
          issues.push(issue('error', 'PACK_FILE_UNEXPECTED', rel, '仅允许根级 pack.json 与 images/ 目录，发现多余目录'));
        }
        continue;
      }

      if (!entry.isFile()) {
        issues.push(issue('error', 'PACK_FILE_UNEXPECTED', rel, '包内只允许普通文件'));
        continue;
      }

      fileCount += 1;
      if (fileCount > PACK_LIMITS.maxFileCount && !countReported) {
        countReported = true;
        issues.push(
          issue('error', 'PACK_LIMIT_EXCEEDED', '.', `文件数超过上限 ${PACK_LIMITS.maxFileCount}（pack.json + images）`),
        );
      }

      let size: number;
      try {
        size = (await lstat(abs)).size;
      } catch (error) {
        issues.push(issue('error', 'DIR_READ_FAILED', rel, `无法读取文件信息：${errorMessage(error)}`));
        continue;
      }

      totalBytes += size;
      if (totalBytes > PACK_LIMITS.maxTotalBytes && !totalReported) {
        totalReported = true;
        issues.push(
          issue('error', 'PACK_LIMIT_EXCEEDED', '.', `文件总大小超过上限 ${PACK_LIMITS.maxTotalBytes / 1024 / 1024} MB`),
        );
      }

      if (rel === packJson) {
        hasPackJson = true;
        if (size > PACK_LIMITS.maxPackJsonBytes) {
          issues.push(
            issue('error', 'PACK_LIMIT_EXCEEDED', packJson, `pack.json 超过上限 ${PACK_LIMITS.maxPackJsonBytes / 1024 / 1024} MB`),
          );
          continue;
        }
        try {
          packJsonText = stripBom(await readFile(abs, 'utf8'));
        } catch (error) {
          issues.push(issue('error', 'DIR_READ_FAILED', packJson, `无法读取 pack.json：${errorMessage(error)}`));
        }
        continue;
      }

      if (rel.startsWith('images/')) {
        if (!isValidImagePath(rel)) {
          issues.push(
            issue('error', 'PACK_FILE_UNEXPECTED', rel, 'images/ 下只允许 images/<文件名>.webp|png|jpg|jpeg（ASCII 文件名，小写扩展名）'),
          );
          continue;
        }
        imageFiles.add(rel);
        if (size > PACK_LIMITS.maxSingleFileBytes) {
          issues.push(
            issue('error', 'PACK_LIMIT_EXCEEDED', rel, `单张图片超过上限 ${PACK_LIMITS.maxSingleFileBytes / 1024 / 1024} MB`),
          );
        }
        continue;
      }

      issues.push(issue('error', 'PACK_FILE_UNEXPECTED', rel, '仅允许根级 pack.json 与 images/ 目录，发现多余文件'));
    }
  };

  await walk(dir, '');

  if (!hasPackJson) {
    issues.push(issue('error', 'PACK_JSON_MISSING', packJson, '包目录根部缺少 pack.json'));
  }

  return { kind: 'directory', packJson: packJsonText, imageFiles, issues };
}
