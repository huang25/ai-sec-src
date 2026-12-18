/** 与百分比显示精度一致，避免 89.999% 显示 90.00% 却仍落在低一档。 */
export function successRateClass(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return 'rate-unknown';
  const displayed = Number(rate.toFixed(2));
  return displayed >= 90 ? 'rate-high' : displayed >= 80 ? 'rate-good' : displayed >= 60 ? 'rate-fair' : 'rate-low';
}
