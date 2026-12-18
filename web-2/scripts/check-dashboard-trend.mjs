// Run from web-2: node scripts/check-dashboard-trend.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const requests = [];
let rows = [];
const api = { gateway: {
  dashboardOverview: async params => { requests.push(params); return { can_view_org: true, rows }; },
  quotaSelf: async () => ({ quota: 500000, used_quota: 0 }),
} };
const cache = new Map();
function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename);
  const mod = { exports: {} };
  const localRequire = name => {
    if (name === 'vue') return { ...vue, onMounted() {}, onBeforeUnmount() {} };
    if (name === 'vue-router') return { useRoute: () => ({ query: {} }) };
    if (name === '@/api/') return { default: api };
    if (name === '@/permission') return { hasPermission: () => false };
    if (name === '@/store/modules/user') return { useUserStore: () => ({ userInfo: {} }) };
    if (name === './dashboardIcons') return { dashboardIcons: {} };
    const candidate = name.startsWith('@/') ? path.resolve('src', name.slice(2)) : path.resolve(path.dirname(filename), name);
    return load(candidate + '.ts');
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: mod.exports, module: mod, require: localRequire, setTimeout, clearTimeout });
  cache.set(filename, mod.exports);
  return mod.exports;
}
const { localDay, dayTimestamp } = load('src/utils/date-range.ts');
const anchor = localDay();
const dayAgo = n => new Date(dayTimestamp(anchor) - n * 86400000).toISOString().slice(0, 10);
rows = Array.from({ length: 30 }, (_, i) => ({ day: dayAgo(i), user: '1', model: 'model-a', count: i + 1,
  success: i + 1, tokens: 100, inputTokens: 50, outputTokens: 50, quota: 0.001 * (i + 1), latencySum: 100, latencyCount: 1 }));
rows.push({ ...rows[0], day: dayAgo(60), count: 100 });
const dashboard = load('src/views/dashboard/overview/useDashboard.ts').useDashboard();
await dashboard.refresh();
assert.equal(dashboard.preset.value, 'all');
assert.equal(requests.at(-1).start, undefined);
assert.equal(requests.at(-1).end, undefined);
assert.equal(dashboard.data.value.total.count, 565);
assert.deepEqual(Array.from(dashboard.metrics.value, metric => metric.label), [
  '调用次数', '额度消耗', 'Token 用量', '调用成功率', '输入 Token', '输出 Token', '平均 RPM', '平均 TPM',
]);
assert.equal(dashboard.trend.value.total.count, 465);
assert.equal(dashboard.trend.value.days, 30);
assert.equal(dashboard.trend.value.series[0].date, dayAgo(29));
assert.equal(dashboard.trend.value.series.at(-1).date, anchor);
for (const [days, count] of [[7, 28], [1, 1]]) {
  dashboard.preset.value = days;
  await vue.nextTick(); await dashboard.refresh();
  assert.equal(dashboard.trend.value.days, days);
  assert.equal(dashboard.trend.value.total.count, count);
}
dashboard.preset.value = 'all';
await vue.nextTick(); await dashboard.refresh();
assert.equal(dashboard.trend.value.days, 30);
assert.equal(dashboard.data.value.total.count, 565);
dashboard.preset.value = 'custom';
dashboard.customStart.value = dayAgo(60);
dashboard.customEnd.value = anchor;
await vue.nextTick(); await dashboard.refresh();
assert.equal(dashboard.rangeError.value, '');
assert.equal(requests.at(-1).start, dayAgo(60));
assert.equal(requests.at(-1).end, anchor);
assert.equal(dashboard.trend.value.days, 61);
assert.equal(dashboard.trend.value.series.length, 61);
assert.equal(dashboard.trend.value.series[0].date, dayAgo(60));
assert.equal(dashboard.trend.value.series.at(-1).date, anchor);
assert.equal(dashboard.trend.value.total.count, 565);
const { buildDocumentTrend } = load('src/views/netdisk/document-trend.ts');
const geometry = buildDocumentTrend([{ day: anchor, value: .03 }], { width: 450, minStep: .001 });
assert.ok(geometry.upper < .04);
assert.ok(geometry.baseline - geometry.points[0].y > 100);
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
for (const filename of ['src/views/dashboard/overview/overview-trend-chart.vue', 'src/views/dashboard/overview/overview-ranking.vue']) {
  const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename });
  assert.deepEqual(errors, []);
  const script = compileScript(descriptor, { id: 'dashboard-trend' });
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename, id: 'dashboard-trend', compilerOptions: { bindingMetadata: script.bindings } }).errors, []);
}
const { successRateClass } = load('src/views/dashboard/overview/success-rate.ts');
for (const [rate, expected] of [[100, 'rate-high'], [90, 'rate-high'], [89, 'rate-good'], [80, 'rate-good'], [79, 'rate-fair'], [60, 'rate-fair'], [59, 'rate-low'], [0, 'rate-low'], [null, 'rate-unknown']]) {
  assert.equal(successRateClass(rate), expected);
}
console.log('PASS: eight ordered metrics, unbounded totals, 30-day default trend, selected ranges, four success grades, decimal axis and chart/ranking SFCs.');
