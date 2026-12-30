import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PACK_LIMITS, isValidImagePath } from '@lvyou/core';
import type { TripPack } from '@lvyou/core';

const IMAGE_MIME: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

export interface ParsedPackFile {
  input: unknown;
  images: Record<string, string>;
  errors: string[];
  name: string;
}

function bytesToDataUrl(bytes: Uint8Array, path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  const mime = IMAGE_MIME[extension] ?? 'application/octet-stream';
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const match = /^data:[^;]+;base64,(.*)$/.exec(dataUrl);
  if (!match) return null;
  const binary = atob(match[1] ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  if (!url || typeof fetch !== 'function') return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** H5 内存解析 .lvpack / .json；不解压到磁盘，不信任归档中的路径。 */
export async function parsePackFile(file: File): Promise<ParsedPackFile> {
  const errors: string[] = [];
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    try {
      return { input: JSON.parse(await file.text()) as unknown, images: {}, errors, name: file.name };
    } catch (error) {
      return {
        input: null,
        images: {},
        errors: [`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`],
        name: file.name,
      };
    }
  }

  if (!lower.endsWith('.lvpack') && !lower.endsWith('.zip')) {
    return { input: null, images: {}, errors: ['只支持 .lvpack、.zip 或 pack.json'], name: file.name };
  }
  if (file.size > PACK_LIMITS.maxTotalBytes) {
    return { input: null, images: {}, errors: ['文件超过 50MB 上限'], name: file.name };
  }

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    return {
      input: null,
      images: {},
      errors: [`压缩包读取失败：${error instanceof Error ? error.message : String(error)}`],
      name: file.name,
    };
  }

  const images: Record<string, string> = {};
  let packBytes: Uint8Array | null = null;
  let fileCount = 0;
  let totalBytes = 0;
  for (const [path, bytes] of Object.entries(entries)) {
    fileCount += 1;
    totalBytes += bytes.length;
    if (path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('..')) {
      errors.push(`不安全的归档路径：${path}`);
      continue;
    }
    if (path === 'pack.json') {
      if (bytes.length > PACK_LIMITS.maxPackJsonBytes) errors.push('pack.json 超过 5MB 上限');
      else packBytes = bytes;
      continue;
    }
    if (!isValidImagePath(path)) {
      errors.push(`压缩包只允许根级 pack.json 与 images/ 下图片：${path}`);
      continue;
    }
    if (bytes.length > PACK_LIMITS.maxSingleFileBytes) {
      errors.push(`图片超过 10MB 上限：${path}`);
      continue;
    }
    images[path] = bytesToDataUrl(bytes, path);
  }
  if (fileCount > PACK_LIMITS.maxFileCount) errors.push(`文件数超过 ${PACK_LIMITS.maxFileCount} 上限`);
  if (totalBytes > PACK_LIMITS.maxTotalBytes) errors.push('压缩包解压后超过 50MB 上限');
  if (!packBytes) {
    errors.push('压缩包根部缺少 pack.json');
    return { input: null, images: {}, errors, name: file.name };
  }
  try {
    return { input: JSON.parse(strFromU8(packBytes)) as unknown, images, errors, name: file.name };
  } catch (error) {
    return {
      input: null,
      images: {},
      errors: [...errors, `pack.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`],
      name: file.name,
    };
  }
}

/** 打包导出：始终带上 pack.json 与当前图片；图片无法读取时返回 error，避免导出半成品。 */
export async function buildTripPackZip(
  pack: TripPack,
  resolveImage: (path: string) => string,
): Promise<{ bytes: Uint8Array | null; errors: string[] }> {
  const errors: string[] = [];
  const entries: Record<string, Uint8Array> = {
    'pack.json': strToU8(JSON.stringify(pack, null, 2)),
  };
  const paths = new Set<string>();
  for (const poi of pack.pois) if (poi.photo) paths.add(poi.photo);
  for (const food of pack.foods) if (food.photo) paths.add(food.photo);
  for (const source of pack.sources) for (const path of source.files) paths.add(path);
  for (const path of paths) {
    const url = resolveImage(path);
    const bytes = url.startsWith('data:') ? dataUrlToBytes(url) : await fetchBytes(url);
    if (!bytes) {
      errors.push(`图片无法读取：${path}`);
      continue;
    }
    entries[path] = bytes;
  }
  if (errors.length > 0) return { bytes: null, errors };
  return { bytes: zipSync(entries), errors: [] };
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime: string): void {
  if (typeof document === 'undefined') {
    throw new Error('当前平台暂只支持 H5 导出，Android 打包后再接文件保存');
  }
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
