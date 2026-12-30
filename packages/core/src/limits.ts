/**
 * Trip Pack 包的硬性限制（PRD NFR-10 / 架构设计 §6）。
 * 校验器、导入流程共用同一组常量，避免两端口径不一致。
 */
export const PACK_LIMITS = {
  /** 解压后（或目录内）全部文件总大小上限：50 MB */
  maxTotalBytes: 50 * 1024 * 1024,
  /** 文件数上限（pack.json + images） */
  maxFileCount: 300,
  /** 单个图片文件大小上限：10 MB */
  maxSingleFileBytes: 10 * 1024 * 1024,
  /** pack.json 大小上限：5 MB */
  maxPackJsonBytes: 5 * 1024 * 1024,
  /** 允许的图片扩展名（小写比较） */
  allowedImageExtensions: ['webp', 'png', 'jpg', 'jpeg'],
} as const;

export type PackLimits = typeof PACK_LIMITS;
