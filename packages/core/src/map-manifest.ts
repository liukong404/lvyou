import { z } from 'zod';
import { calendarDateSchema } from './schema.js';

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
  } catch {
    return false;
  }
}

const PLACEHOLDER_RE =
  /^(?:todo|tbd|n\/?a|pending|unknown|placeholder|test|待定|待补充|待确认|暂无|未配置|占位|占位符)$/i;

function notPlaceholder(label: string) {
  return z.string().refine((value) => !PLACEHOLDER_RE.test(value.trim()), {
    message: `${label}不能是占位值；合规数据未取得时不得生成可发布清单`,
  });
}

const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label}不能为空`).max(max, `${label}不能超过 ${max} 个字符`);

/**
 * `packages/map-data/map-manifest.json` 的结构契约。
 *
 * 注意：结构校验通过不等于合规已核准。审图号真实有效、许可允许本项目使用、
 * CRS 与数据一致，仍必须由 T25 的人工核验签字确认；该函数只阻止缺项、
 * 空白值、明显占位值和自相矛盾的简化声明流入 UI。
 */
export const mapManifestSchema = z
  .strictObject({
    sourceName: requiredText('sourceName', 120),
    sourceUrl: z
      .string()
      .trim()
      .max(500, 'sourceUrl 不能超过 500 个字符')
      .refine(isHttpUrl, 'sourceUrl 必须是 HTTP(S) 地址'),
    reviewNumber: notPlaceholder('审图号').pipe(requiredText('审图号', 80)),
    sourceVersion: requiredText('sourceVersion', 80),
    license: notPlaceholder('许可').pipe(requiredText('许可', 200)),
    crs: requiredText('crs', 40),
    simplified: z.boolean(),
    simplificationBasis: z
      .string()
      .trim()
      .min(1, 'simplificationBasis 不为空时必须填写简化依据')
      .max(500, 'simplificationBasis 不能超过 500 个字符')
      .nullable(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'sha256 必须是 64 位小写十六进制'),
    generatedAt: calendarDateSchema,
  })
  .superRefine((manifest, ctx) => {
    if (manifest.simplified && manifest.simplificationBasis == null) {
      ctx.addIssue({
        code: 'custom',
        path: ['simplificationBasis'],
        message: '声明 simplified=true 时必须填写简化依据',
      });
    }
  });

export type MapManifest = z.infer<typeof mapManifestSchema>;

export interface MapManifestIssue {
  path: string;
  message: string;
}

export type MapManifestValidationResult =
  | { ok: true; manifest: MapManifest }
  | { ok: false; issues: readonly MapManifestIssue[] };

/** 校验并返回清单；不读取网络、不修改输入。 */
export function validateMapManifest(input: unknown): MapManifestValidationResult {
  const parsed = mapManifestSchema.safeParse(input);
  if (parsed.success) return { ok: true, manifest: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
      message: issue.message,
    })),
  };
}
