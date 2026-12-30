import type { PackIssue, PackValidationReport } from './types.js';

function countBySeverity(issues: PackIssue[], severity: PackIssue['severity']): number {
  return issues.filter((item) => item.severity === severity).length;
}

function kindLabel(kind: PackValidationReport['kind']): string {
  if (kind === 'directory') return '目录';
  if (kind === 'zip') return 'zip';
  return '未知';
}

/** 人类可读的校验报告（无 emoji、无颜色控制符，便于日志与 CI 归档）。 */
export function formatReport(report: PackValidationReport): string {
  const lines: string[] = [];
  const errors = countBySeverity(report.issues, 'error');
  const warnings = countBySeverity(report.issues, 'warning');

  lines.push(`Trip Pack v1 校验：${report.ok ? '通过' : '未通过'}`);
  lines.push(`目标：${report.target}（${kindLabel(report.kind)}）`);

  const summary = report.summary;
  if (summary) {
    lines.push(`城市：${summary.city}（${summary.province}，${summary.adminCode}）`);
    lines.push(`行程：${summary.title} · ${summary.status} · ${summary.startDate} → ${summary.endDate}`);
    lines.push(
      `内容：POI ${summary.counts.pois}（景点 ${summary.counts.spots} / 美食 ${summary.counts.foodPois}）· 美食条目 ${summary.counts.foods} · 天数 ${summary.counts.days} · 指南 ${summary.counts.guideSections} 节 · 来源 ${summary.counts.sources} · 图片 ${summary.counts.referencedImages}`,
    );
    lines.push(`坐标：已定位 ${summary.locatedPois} · 未定位 ${summary.unlocatedPois}`);
  }

  lines.push(`结果：${errors} 个错误，${warnings} 个警告`);
  if (report.issues.length > 0) {
    lines.push('问题：');
    for (const item of report.issues) {
      const label = item.severity === 'error' ? '错误' : '警告';
      lines.push(`  [${label}] ${item.code} ${item.path}：${item.message}`);
    }
  }
  return lines.join('\n');
}
