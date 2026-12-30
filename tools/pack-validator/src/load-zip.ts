import path from 'node:path';
import * as yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import { PACK_LIMITS, isValidImagePath } from '@lvyou/core';
import { issue, safeLabel, stripBom } from './types.js';
import type { LoadedInput, PackIssue } from './types.js';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 路径安全：拒绝绝对路径、盘符、反斜杠、NUL 与 .. 段。 */
export function isUnsafeZipEntryName(name: string): boolean {
  if (name.length === 0) return true;
  if (name.includes('\0')) return true;
  if (name.includes('\\')) return true;
  if (name.startsWith('/')) return true;
  if (/^[A-Za-z]:/.test(name)) return true;
  return name.split('/').includes('..');
}

/** 目录条目的外部属性最高位是否表示符号链接（仅 Unix 创建者有意义）。 */
function isSymlinkEntry(entry: Entry): boolean {
  const madeByUnix = (entry.versionMadeBy >>> 8) === 3;
  if (!madeByUnix) return false;
  const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
  return fileType === 0o120000;
}

/**
 * yauzl 在 strictFileNames 模式下会先于 entry 事件校验条目名并抛错：
 * "invalid relative path: ..." / "absolute path: ..." / "invalid characters in fileName: ..."。
 * 这类错误是“非法条目名”，不是文件损坏，需要区分错误码。
 */
function unsafeEntryNameFromError(message: string): string | null {
  for (const prefix of ['invalid relative path: ', 'absolute path: ', 'invalid characters in fileName: ']) {
    if (message.startsWith(prefix)) return message.slice(prefix.length);
  }
  return null;
}

/**
 * 读取并校验 zip 结构（不落盘、不解压到目录）。
 *
 * 安全与限制：
 * - 拒绝绝对路径 / 盘符 / 反斜杠 / .. / NUL / 符号链接条目（yauzl 与我们各校验一遍）；
 * - 仅允许根级 pack.json 与 images/ 下的 webp|png|jpg|jpeg；
 * - 禁止重名条目；
 * - 条目数 ≤ 300、解压后总大小 ≤ 50MB、单图 ≤ 10MB、pack.json ≤ 5MB；
 * - 所有允许的条目都会被完整读取（校验 CRC 与声明大小），但只有 pack.json 保留在内存。
 */
export function loadZip(zipPath: string): Promise<LoadedInput> {
  return new Promise((resolve) => {
    const issues: PackIssue[] = [];
    const imageFiles = new Set<string>();
    const seenEntries = new Set<string>();
    let packJson: string | null = null;
    let hasPackJson = false;
    let fileCount = 0;
    let totalBytes = 0;
    let countReported = false;
    let totalReported = false;
    let settled = false;
    let zipfile: ZipFile | undefined;

    const settle = (): void => {
      if (settled) return;
      settled = true;
      if (zipfile?.isOpen) {
        try {
          zipfile.close();
        } catch {
          // 关闭失败不影响校验结论
        }
      }
      if (!hasPackJson && !issues.some((item) => item.code === 'PACK_JSON_MISSING')) {
        issues.push(issue('error', 'PACK_JSON_MISSING', 'pack.json', 'zip 根部缺少 pack.json'));
      }
      resolve({ kind: 'zip', packJson, imageFiles, issues });
    };

    yauzl.open(
      zipPath,
      { lazyEntries: true, decodeStrings: true, validateEntrySizes: true, strictFileNames: true },
      (openError, opened) => {
        if (openError || !opened) {
          issues.push(issue('error', 'ZIP_READ_FAILED', path.basename(zipPath), `不是有效的 zip 文件：${errorMessage(openError)}`));
          settle();
          return;
        }
        zipfile = opened;

        opened.on('error', (error) => {
          const message = errorMessage(error);
          const unsafeName = unsafeEntryNameFromError(message);
          if (unsafeName !== null) {
            issues.push(
              issue('error', 'ZIP_UNSAFE_ENTRY', safeLabel(unsafeName), 'zip 条目使用了绝对路径、盘符、反斜杠或 ..，已拒绝'),
            );
          } else {
            issues.push(issue('error', 'ZIP_READ_FAILED', path.basename(zipPath), `zip 读取失败：${message}`));
          }
          settle();
        });

        opened.on('end', () => settle());

        const handleEntry = async (entry: Entry): Promise<void> => {
          const name = entry.fileName;

          if (isUnsafeZipEntryName(name)) {
            issues.push(
              issue('error', 'ZIP_UNSAFE_ENTRY', safeLabel(name), 'zip 条目使用了绝对路径、盘符、反斜杠或 ..，已拒绝'),
            );
            return;
          }

          if (name.endsWith('/')) {
            // 允许显式的 images/ 目录条目（不占文件数）；其它目录条目一律拒绝。
            if (name !== 'images/') {
              issues.push(issue('error', 'PACK_FILE_UNEXPECTED', safeLabel(name), '仅允许根级 pack.json 与 images/ 目录，发现多余目录条目'));
            }
            return;
          }

          if (isSymlinkEntry(entry)) {
            issues.push(issue('error', 'PACK_SYMLINK_REJECTED', safeLabel(name), 'zip 内不允许符号链接条目'));
            return;
          }

          fileCount += 1;
          if (fileCount > PACK_LIMITS.maxFileCount && !countReported) {
            countReported = true;
            issues.push(
              issue('error', 'PACK_LIMIT_EXCEEDED', '.', `条目数超过上限 ${PACK_LIMITS.maxFileCount}（pack.json + images）`),
            );
          }
          totalBytes += entry.uncompressedSize;
          if (totalBytes > PACK_LIMITS.maxTotalBytes && !totalReported) {
            totalReported = true;
            issues.push(
              issue('error', 'PACK_LIMIT_EXCEEDED', '.', `解压后总大小超过上限 ${PACK_LIMITS.maxTotalBytes / 1024 / 1024} MB`),
            );
          }

          const isPackJson = name === 'pack.json';
          const isImage = isValidImagePath(name);
          if (!isPackJson && !isImage) {
            issues.push(
              issue('error', 'PACK_FILE_UNEXPECTED', safeLabel(name), '仅允许根级 pack.json 与 images/ 下的 webp|png|jpg|jpeg（ASCII 文件名，小写扩展名）'),
            );
            return;
          }

          if (seenEntries.has(name)) {
            issues.push(issue('error', 'PACK_FILE_DUPLICATE', safeLabel(name), 'zip 内存在重名条目'));
            return;
          }
          seenEntries.add(name);

          let maxBytes: number;
          if (isPackJson) {
            hasPackJson = true;
            maxBytes = PACK_LIMITS.maxPackJsonBytes;
            if (entry.uncompressedSize > maxBytes) {
              issues.push(
                issue('error', 'PACK_LIMIT_EXCEEDED', 'pack.json', `pack.json 超过上限 ${PACK_LIMITS.maxPackJsonBytes / 1024 / 1024} MB`),
              );
              return;
            }
          } else {
            imageFiles.add(name);
            maxBytes = PACK_LIMITS.maxSingleFileBytes;
            if (entry.uncompressedSize > maxBytes) {
              issues.push(
                issue('error', 'PACK_LIMIT_EXCEEDED', safeLabel(name), `单张图片超过上限 ${PACK_LIMITS.maxSingleFileBytes / 1024 / 1024} MB`),
              );
              return;
            }
          }

          await new Promise<void>((resolveStream, rejectStream) => {
            opened.openReadStream(entry, (streamError, stream) => {
              if (streamError || !stream) {
                rejectStream(streamError ?? new Error('无法打开条目流'));
                return;
              }
              const chunks: Buffer[] = [];
              let actualBytes = 0;
              stream.on('data', (chunk: Buffer) => {
                actualBytes += chunk.length;
                if (actualBytes > maxBytes) {
                  stream.destroy(new Error('解压后的数据超过大小上限'));
                  return;
                }
                if (isPackJson) chunks.push(chunk);
              });
              stream.on('error', (error) => rejectStream(error));
              stream.on('end', () => {
                if (isPackJson) packJson = stripBom(Buffer.concat(chunks).toString('utf8'));
                resolveStream();
              });
            });
          });
        };

        opened.on('entry', (entry) => {
          void handleEntry(entry).then(
            () => {
              if (settled) return;
              if (opened.isOpen) opened.readEntry();
              else settle();
            },
            (error: unknown) => {
              issues.push(
                issue('error', 'ZIP_ENTRY_CORRUPT', safeLabel(entry.fileName), `条目读取失败（可能损坏或大小不符）：${errorMessage(error)}`),
              );
              if (settled) return;
              if (opened.isOpen) opened.readEntry();
              else settle();
            },
          );
        });

        opened.readEntry();
      },
    );
  });
}
