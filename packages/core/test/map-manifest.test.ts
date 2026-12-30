import { describe, expect, it } from 'vitest';
import { validateMapManifest } from '../src/map-manifest.js';

const validManifest = {
  sourceName: '自然资源部标准地图服务',
  sourceUrl: 'https://bzdt.ch.mnr.gov.cn/',
  reviewNumber: 'GS(2024)0650号',
  sourceVersion: '2024 年版',
  license: '自然资源部标准地图使用许可（以官方页面为准）',
  crs: 'CGCS2000',
  simplified: false,
  simplificationBasis: null,
  sha256: 'a'.repeat(64),
  generatedAt: '2026-12-30',
};

describe('validateMapManifest', () => {
  it('接受结构完整的清单并返回解析后的对象', () => {
    const result = validateMapManifest(validManifest);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest).toEqual(validManifest);
  });

  it('接受有简化依据的清单', () => {
    const result = validateMapManifest({
      ...validManifest,
      simplified: true,
      simplificationBasis: '经许可按官方简化规则生成',
    });
    expect(result.ok).toBe(true);
  });

  it.each(['reviewNumber', 'license', 'sourceName', 'sourceVersion', 'crs', 'sha256'] as const)(
    '缺少必填字段 %s 时拒绝',
    (field) => {
      const copy: Record<string, unknown> = { ...validManifest };
      delete copy[field];
      const result = validateMapManifest(copy);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.some((issue) => issue.path === field)).toBe(true);
    },
  );

  it('拒绝空白审图号、许可或空白简化依据', () => {
    for (const [key, value] of [
      ['reviewNumber', '   '],
      ['license', ''],
      ['simplificationBasis', '   '],
    ] as const) {
      const result = validateMapManifest({ ...validManifest, [key]: value });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.some((issue) => issue.path === key)).toBe(true);
    }
  });

  it.each(['TODO', '待定', '待补充', '未配置', 'placeholder', 'TBD', 'N/A'])(
    '拒绝占位审图号 %s',
    (reviewNumber) => {
      const result = validateMapManifest({ ...validManifest, reviewNumber });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.some((issue) => issue.path === 'reviewNumber')).toBe(true);
      }
    },
  );

  it('拒绝占位许可', () => {
    const result = validateMapManifest({ ...validManifest, license: '待确认' });
    expect(result.ok).toBe(false);
  });

  it('声明简化但没有依据时拒绝', () => {
    const result = validateMapManifest({
      ...validManifest,
      simplified: true,
      simplificationBasis: null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.path === 'simplificationBasis')).toBe(true);
    }
  });

  it('拒绝非 HTTP(S) 来源、非法哈希、非法日期与多余字段', () => {
    for (const patch of [
      { sourceUrl: 'javascript:alert(1)' },
      { sourceUrl: 'ftp://example.com/map.zip' },
      { sha256: 'A'.repeat(64) },
      { sha256: 'a'.repeat(63) },
      { generatedAt: '2026-02-30' },
      { sourceName: 'x'.repeat(121) },
      { unexpected: true },
    ]) {
      expect(validateMapManifest({ ...validManifest, ...patch }).ok).toBe(false);
    }
  });

  it('非对象输入返回可读问题而不是抛异常', () => {
    for (const input of [null, undefined, 'manifest', 42, []]) {
      const result = validateMapManifest(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.length).toBeGreaterThan(0);
        expect(result.issues[0]!.path).toBeTruthy();
      }
    }
  });
});
