import type { IssueSeverity, TripPackSummary, ValidationIssueCode } from '@lvyou/core';

/** CLI 层新增的错误码（文件系统 / zip / JSON 解析）。 */
export type CliIssueCode =
  | 'PATH_NOT_FOUND'
  | 'PACK_JSON_MISSING'
  | 'PACK_JSON_INVALID'
  | 'PACK_FILE_UNEXPECTED'
  | 'PACK_FILE_DUPLICATE'
  | 'PACK_SYMLINK_REJECTED'
  | 'PACK_LIMIT_EXCEEDED'
  | 'ZIP_UNSAFE_ENTRY'
  | 'ZIP_ENTRY_CORRUPT'
  | 'ZIP_READ_FAILED'
  | 'DIR_READ_FAILED';

export type PackIssueCode = ValidationIssueCode | CliIssueCode;

export interface PackIssue {
  severity: IssueSeverity;
  code: PackIssueCode;
  path: string;
  message: string;
}

export type PackInputKind = 'directory' | 'zip';

export interface LoadedInput {
  kind: PackInputKind;
  /** pack.json 的原始文本；不存在或不可读时为 null。 */
  packJson: string | null;
  /** 包内实际存在的合法图片相对路径（images/xxx.ext）。 */
  imageFiles: Set<string>;
  issues: PackIssue[];
}

export interface PackValidationReport {
  ok: boolean;
  target: string;
  kind?: PackInputKind;
  issues: PackIssue[];
  summary?: TripPackSummary;
}

export function issue(severity: IssueSeverity, code: PackIssueCode, path: string, message: string): PackIssue {
  return { severity, code, path, message };
}

/** 去掉 UTF-8 BOM（部分 Windows 工具会写入）。 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** 报告里的条目名可能来自不可信 zip，限制长度并去掉控制字符。 */
export function safeLabel(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '?');
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned;
}
