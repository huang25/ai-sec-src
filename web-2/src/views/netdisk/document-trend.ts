/**
 * 折线图几何计算（移植自 front/document-trend.mjs）
 *
 * 与原版的差异：原版把纵轴字段写死为 `views`（浏览次数），
 * 这里泛化为 `value`，让「浏览量 / 容量 / 流量」共用同一套图表组件。
 */

export interface TrendInput {
  /** YYYY-MM-DD */
  day: string;
  value: number;
}

export interface TrendPoint extends TrendInput {
  x: number;
  y: number;
}

export interface TrendTick {
  value: number;
  y: number;
}

export interface TrendLabel {
  index: number;
  day: string;
  text: string;
  x: number;
}

export interface TrendChart {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  plotWidth: number;
  plotHeight: number;
  baseline: number;
  upper: number;
  points: TrendPoint[];
  path: string;
  ticks: TrendTick[];
  labels: TrendLabel[];
  total: number;
}

/** 2026-10-08 → 10.8 */
export function shortDocumentDate(day: string): string {
  const [, month, date] = String(day || '').split('-');
  return month && date ? `${Number(month)}.${Number(date)}` : String(day || '');
}

export function buildDocumentTrend(
  series: TrendInput[] = [],
  { width = 600, height = 280, minStep = 1, maxLabels = 8 }: { width?: number; height?: number; minStep?: number; maxLabels?: number } = {},
): TrendChart {
  const w = Math.max(220, Number(width) || 600);
  const h = Math.max(220, Number(height) || 280);
  const left = 40;
  const right = 20;
  const top = 22;
  const bottom = 36;
  const plotWidth = w - left - right;
  const plotHeight = h - top - bottom;

  const maximum = series.reduce((max, row) => Math.max(max, Number(row.value) || 0), 0);
  const stepUnit = Number.isFinite(minStep) && minStep > 0 ? minStep : 1;
  const step = Math.max(stepUnit, Math.ceil(maximum / 4 / stepUnit) * stepUnit);
  const upper = step * 4;

  const points: TrendPoint[] = series.map((row, index) => {
    const value = Math.max(0, Number(row.value) || 0);
    return {
      ...row,
      value,
      x: left + (series.length === 1 ? plotWidth / 2 : (index * plotWidth) / Math.max(1, series.length - 1)),
      y: top + plotHeight - (value / upper) * plotHeight,
    };
  });

  const labelCount = Math.min(points.length, Math.max(2, Math.min(maxLabels, Math.floor(plotWidth / 64) + 1)));
  const indexes = [
    ...new Set(
      Array.from({ length: labelCount }, (_, index) =>
        labelCount === 1 ? 0 : Math.round((index * (points.length - 1)) / (labelCount - 1)),
      ),
    ),
  ];

  return {
    width: w,
    height: h,
    left,
    right,
    top,
    bottom,
    plotWidth,
    plotHeight,
    baseline: top + plotHeight,
    upper,
    points,
    path: points
      .map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
      .join(' '),
    ticks: Array.from({ length: 5 }, (_, index) => ({
      value: index * step,
      y: top + plotHeight - ((index * step) / upper) * plotHeight,
    })),
    labels: indexes.map((index) => ({
      index,
      day: points[index].day,
      text: shortDocumentDate(points[index].day),
      x: points[index].x,
    })),
    total: points.reduce((sum, point) => sum + point.value, 0),
  };
}
