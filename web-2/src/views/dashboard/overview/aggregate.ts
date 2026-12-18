/**
 * 数据看板聚合
 *
 * 移植自产品原型 `front/dashboard-data.mjs` + `front/gateway-data.mjs` 的纯函数部分。
 * 这里刻意不依赖 Vue / 不依赖接口，便于单测，也便于后续把数据源换成后端聚合接口。
 */

import { dayTimestamp, localDay, resolveDateRange } from '@/utils/date-range';
import type { DatePreset } from '@/utils/date-range';

export { dayTimestamp, localDay, resolveDateRange } from '@/utils/date-range';
export type { DatePreset, DateRangeResult } from '@/utils/date-range';

export type DashboardChartKey = 'count' | 'tokens' | 'quota';
export type DashboardScope = 'org' | 'self';

/** 聚合输入：一行 = 一天 / 一个用户 / 一个模型的汇总 */
export interface DashboardRow {
  day: string;
  user: string;
  model: string;
  count: number;
  success: number;
  failures?: number;
  unknown?: number;
  attempts?: number;
  missingCapture?: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  quota: number;
  latencySum: number;
  latencyCount: number;
}

export interface DashboardTotal {
  count: number;
  success: number;
  failures: number;
  unknown: number;
  attempts: number;
  missingCapture: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  unclassifiedTokens: number;
  quota: number;
  rpm: number;
  tpm: number;
  successRate: number | null;
  latency: number | null;
}

export interface DashboardGroupRow {
  name: string;
  count: number;
  tokens: number;
  quota: number;
  success: number;
  successRate: number | null;
  latency: number | null;
}

export interface DashboardSeriesPoint {
  date: string;
  label: string;
  count: number;
  tokens: number;
  quota: number;
  value: number;
  /** SVG 折线坐标（viewBox 740×220），与原型保持一致 */
  x: number;
  y: number;
}

export interface DashboardAggregate {
  total: DashboardTotal;
  modelRows: DashboardGroupRow[];
  userRows: DashboardGroupRow[];
  series: DashboardSeriesPoint[];
  maximum: number;
  start: string;
  end: string;
  days: number;
  error: string;
  empty: boolean;
}

export interface AggregateOptions {
  scope?: DashboardScope;
  selfUser?: string;
  model?: string;
  days?: DatePreset;
  chart?: DashboardChartKey;
  start?: string;
  end?: string;
  anchor?: string;
}

interface GroupAcc {
  count: number;
  tokens: number;
  quota: number;
  success: number;
  latencySum: number;
  latencyCount: number;
}

function emptyGroup(name: string): GroupAcc & { name: string } {
  return { name, count: 0, tokens: 0, quota: 0, success: 0, latencySum: 0, latencyCount: 0 };
}

function toGroupRow(acc: GroupAcc & { name: string }): DashboardGroupRow {
  return {
    name: acc.name,
    count: acc.count,
    tokens: acc.tokens,
    quota: acc.quota,
    success: acc.success,
    successRate: acc.count ? (acc.success / acc.count) * 100 : null,
    latency: acc.latencyCount ? acc.latencySum / acc.latencyCount : null,
  };
}

export function aggregateDashboard(
  rows: DashboardRow[],
  options: AggregateOptions = {},
): DashboardAggregate {
  const {
    scope = 'self',
    selfUser = '',
    model = 'all',
    days = 'all',
    chart = 'count',
    start: customStart = '',
    end: customEnd = '',
    anchor = localDay(),
  } = options;

  const selectedRange = resolveDateRange({ days, start: customStart, end: customEnd, anchor });
  const scopedRows = rows.filter(r => (scope === 'org' || r.user === selfUser) && (model === 'all' || r.model === model));
  // 全部数据的趋势与每分钟均值覆盖最早记录至今日，不额外过滤历史记录。
  const allDays = scopedRows.map(r => r.day).filter(day => Number.isFinite(dayTimestamp(day))).sort();
  const lastDay = allDays[allDays.length - 1] || anchor;
  const range = selectedRange.valid && !selectedRange.start
    ? resolveDateRange({ days: 'custom', start: allDays[0] || anchor, end: lastDay > anchor ? lastDay : anchor })
    : selectedRange;
  const { start, end, days: countDays } = range;

  const filtered = range.valid
    ? rows.filter(
        (r) =>
          r.day >= start &&
          r.day <= end &&
          (scope === 'org' || r.user === selfUser) &&
          (model === 'all' || r.model === model),
      )
    : [];

  const total: DashboardTotal = {
    count: 0,
    success: 0,
    failures: 0,
    unknown: 0,
    attempts: 0,
    missingCapture: 0,
    tokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    unclassifiedTokens: 0,
    quota: 0,
    rpm: 0,
    tpm: 0,
    successRate: null,
    latency: null,
  };

  const dateMap = new Map<string, { count: number; tokens: number; quota: number }>();
  const startTs = dayTimestamp(start);
  for (let i = 0; i < countDays; i++) {
    const day = new Date(startTs + i * 86400000).toISOString().slice(0, 10);
    dateMap.set(day, { count: 0, tokens: 0, quota: 0 });
  }

  const modelMap = new Map<string, GroupAcc & { name: string }>();
  const userMap = new Map<string, GroupAcc & { name: string }>();
  let latencySum = 0;
  let latencyCount = 0;

  for (const row of filtered) {
    total.count += row.count;
    total.success += row.success;
    total.unknown += row.unknown ?? 0;
    total.failures += row.failures ?? Math.max(0, row.count - row.success - (row.unknown ?? 0));
    total.attempts += row.attempts ?? row.count;
    total.missingCapture += row.missingCapture ?? 0;
    total.quota += row.quota;

    const partsKnown =
      Number.isFinite(row.inputTokens) &&
      row.inputTokens >= 0 &&
      Number.isFinite(row.outputTokens) &&
      row.outputTokens >= 0;
    const tokens = Number.isFinite(row.tokens)
      ? row.tokens
      : partsKnown
        ? row.inputTokens + row.outputTokens
        : 0;

    if (partsKnown && row.inputTokens + row.outputTokens === tokens) {
      total.inputTokens += row.inputTokens;
      total.outputTokens += row.outputTokens;
    } else {
      total.unclassifiedTokens += tokens;
    }
    total.tokens += tokens;

    latencySum += row.latencySum;
    latencyCount += row.latencyCount;

    for (const [map, key] of [
      [modelMap, row.model],
      [userMap, row.user],
    ] as const) {
      if (!map.has(key)) map.set(key, emptyGroup(key));
      const entry = map.get(key)!;
      entry.count += row.count;
      entry.success += row.success;
      entry.quota += row.quota;
      entry.tokens += tokens;
      entry.latencySum += row.latencySum;
      entry.latencyCount += row.latencyCount;
    }

    const point = dateMap.get(row.day);
    if (point) {
      point.count += row.count;
      point.tokens += tokens;
      point.quota += row.quota;
    }
  }

  total.rpm = countDays ? total.count / (countDays * 1440) : 0;
  total.tpm = countDays ? total.tokens / (countDays * 1440) : 0;
  total.successRate = total.count ? (total.success / total.count) * 100 : null;
  total.latency = latencyCount ? latencySum / latencyCount : null;

  const modelRows = [...modelMap.values()]
    .map(toGroupRow)
    .sort((a, b) => b.quota - a.quota);
  const userRows = [...userMap.values()].map(toGroupRow).sort((a, b) => b.quota - a.quota);

  const raw = [...dateMap.entries()].map(([date, v]) => ({
    date,
    label: date.slice(5).replace('-', '/'),
    count: v.count,
    tokens: v.tokens,
    quota: v.quota,
    value: v[chart] || 0,
  }));

  const maximum = Math.max(...raw.map((p) => p.value), 1);

  // 单个完整自然日画成柱，而不是编造一条日内曲线（与原型一致）
  const series: DashboardSeriesPoint[] = raw.map((p, i) => ({
    ...p,
    x: raw.length === 1 ? 370 : 52 + (i * 638) / (raw.length - 1),
    y: 170 - (p.value / maximum) * 130,
  }));

  return {
    total,
    modelRows,
    userRows,
    series,
    maximum,
    start,
    end,
    days: countDays,
    error: range.error,
    empty: filtered.length === 0,
  };
}

/* ------------------------------------------------------------------ */
/* 展示格式化                                                          */
/* ------------------------------------------------------------------ */

/** 1.23M / 12.5K / 128 — 与原型 compact() 保持一致 */
export function compactNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000000) return `${(value / 1000000).toFixed(2)}M`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(2)}K`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** 金额：保留 2 位并加千分位 */
export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/* ------------------------------------------------------------------ */
/* 演示数据                                                            */
/* ------------------------------------------------------------------ */

export const DEMO_USERS = ['张晨', '李明', '王悦'];
export const DEMO_MODELS = ['Qwen3-Max', 'DeepSeek-V3.2', 'Qwen3-Embedding'];

const TOKEN_IN = [920, 740, 430];
const TOKEN_OUT = [240, 310, 0];
const PRICE_IN = [0.000012, 0.000005, 0.000001];
const PRICE_OUT = [0.000024, 0.00001, 0];
const LATENCY = [820, 640, 120];
const WEIGHT = [1.5, 0.95, 0.45];

/**
 * 确定性演示数据（同一 anchor 结果稳定，便于肉眼核对与截图对比）。
 * TODO(后端): 接口就绪后删除本函数，改由 GET /api/gw/dashboard/overview 返回同结构的 rows。
 */
export function makeDashboardFixtures(
  anchor: string = localDay(),
  days = 30,
  users: string[] = DEMO_USERS,
): DashboardRow[] {
  const rows: DashboardRow[] = [];
  for (let day = 0; day < days; day++) {
    const date = new Date(Date.parse(`${anchor}T00:00:00Z`) - (days - 1 - day) * 86400000)
      .toISOString()
      .slice(0, 10);
    for (const [u, user] of users.entries()) {
      for (const [m, model] of DEMO_MODELS.entries()) {
        const count = Math.round(
          (178 + day * 13 + ((day * 7) % 11) * 12) * (1 - u * 0.22) * WEIGHT[m],
        );
        const success = count - Math.floor(count * (m === 0 ? 0.012 : 0.006));
        const inputTokens = count * TOKEN_IN[m];
        const outputTokens = m === 2 ? 0 : success * TOKEN_OUT[m];
        const quota =
          Math.round(
            (inputTokens * PRICE_IN[m] + outputTokens * PRICE_OUT[m]) * 100,
          ) / 100;
        rows.push({
          day: date,
          user,
          model,
          count,
          success,
          tokens: inputTokens + outputTokens,
          inputTokens,
          outputTokens,
          quota,
          latencySum: success * LATENCY[m],
          latencyCount: success,
        });
      }
    }
  }
  return rows;
}
