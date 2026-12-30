export function todayIso(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const d = new Date(Date.UTC(year, month - 1, day + days));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export function inclusiveDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = endIso.split('-').map(Number) as [number, number, number];
  const start = Date.UTC(sy, sm - 1, sd);
  const end = Date.UTC(ey, em - 1, ed);
  return Math.max(1, Math.round((end - start) / 86400000) + 1);
}

export function formatDateCn(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return `${year}年${month}月${day}日`;
}

export function formatDateShort(iso: string): string {
  const [, month, day] = iso.split('-').map(Number) as [number, number, number];
  return `${month}月${day}日`;
}

export function formatDateRange(startIso: string, endIso: string): string {
  return `${formatDateCn(startIso)} - ${formatDateCn(endIso)}`;
}

export function weekdayOf(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ]!;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
