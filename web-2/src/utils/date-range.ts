/**
 * 自然日区间工具（移植自 front/gateway-data.mjs）
 *
 * 与 `src/utils/dateUtil.ts`（dayjs 版）分工不同：这里只做「自然日闭区间」的
 * 校验与推导，输出 `YYYY-MM-DD` 字符串，供 `<FrontDateRange>` 与看板聚合共用。
 */

export type DatePreset = 1 | 7 | 30 | 'custom' | 'all';

export interface DateRangeResult {
  start: string;
  end: string;
  days: number;
  error: string;
  valid: boolean;
}

/** 本地自然日（YYYY-MM-DD），避免 UTC 偏移把凌晨的记录算到前一天 */
export function localDay(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayTimestamp(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return NaN;
  const n = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(n)) return NaN;
  return new Date(n).toISOString().slice(0, 10) === day ? n : NaN;
}

/** 自然日闭区间；非 custom 时按 preset 从 anchor 倒推 */
export function resolveDateRange({
  days = 'all',
  start = '',
  end = '',
  anchor = localDay(),
}: { days?: DatePreset; start?: string; end?: string; anchor?: string } = {}): DateRangeResult {
  let from = start;
  let to = end;

  if (days === 'all' || (days === 'custom' && !start && !end)) {
    return { start: '', end: '', days: 0, error: '', valid: true };
  }

  if (days !== 'custom') {
    const n = [1, 7, 30].includes(Number(days)) ? Number(days) : 7;
    to = anchor;
    from = new Date(dayTimestamp(to) - (n - 1) * 86400000).toISOString().slice(0, 10);
  }

  const a = dayTimestamp(from);
  const b = dayTimestamp(to);
  const error = !Number.isFinite(a)
    ? '请选择有效的起始日'
    : !Number.isFinite(b)
      ? '请选择有效的结束日'
      : a > b
        ? '起始日不能晚于结束日'
        : '';

  return {
    start: from,
    end: to,
    days: error ? 0 : Math.round((b - a) / 86400000) + 1,
    error,
    valid: !error,
  };
}
