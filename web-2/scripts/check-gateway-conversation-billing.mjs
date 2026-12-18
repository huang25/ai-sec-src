// Run from web-2: node scripts/check-gateway-conversation-billing.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'

const require = createRequire(import.meta.url)
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc')
const directory = new URL('../src/views/gateway/conversation-log/', import.meta.url)
const transpile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
function load(source, localRequire = require) {
  const mod = { exports: {} }
  vm.runInNewContext(transpile(source), { exports: mod.exports, module: mod, require: localRequire, Intl, Number, Date })
  return mod.exports
}

const billing = load(fs.readFileSync(new URL('billing.ts', directory), 'utf8'))
assert.equal(billing.formatCallAmount({ amount: 0.06045 }), '0.06045')
assert.equal(billing.formatCallAmount({ amount: 0.000002 }), '0.000002')
assert.equal(billing.formatCallAmount({ amount: 0 }), '0.00')
assert.equal(billing.formatCallAmount({ amount: null, billing_status: 'missing' }), '未获取到')
assert.equal(billing.formatCallAmount({ amount: null, billing_status: 'unavailable' }), '暂不可用')
assert.equal(billing.formatCallAmount({}), '未获取到')

for (const file of ['index.vue', 'turn-content.vue']) {
  const { descriptor, errors } = parse(fs.readFileSync(new URL(file, directory), 'utf8'), { filename: file })
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, { id: 'conversation-billing-check' })
  const template = compileTemplate({ source: descriptor.template.content, filename: file,
    id: 'conversation-billing-check', compilerOptions: { bindingMetadata: script.bindings } })
  assert.deepEqual(template.errors, [])
  if (file === 'turn-content.vue') {
    const payload = load(fs.readFileSync(new URL('conversation-payload.ts', directory), 'utf8'))
    const component = load(script.content, name => name === './billing' ? billing
      : name === './conversation-payload' ? payload : require(name))
    const props = vue.reactive({ turn: { id: 280, user_id: 6, amount: 0.06045,
      prompt_tokens: 29705, completion_tokens: 104 } })
    const state = component.default.setup(props, { expose() {} })
    assert.equal(state.metadata.value['消费金额（元）'], '0.06045')
    assert.equal(state.metadata.value['输入 / 输出 Token'], '29705 / 104')
    props.turn = { id: 281, user_id: 6, amount: null, billing_status: 'missing' }
    assert.equal(state.metadata.value['消费金额（元）'], '未获取到')
    assert.equal(state.metadata.value['输入 / 输出 Token'], '未获取到')
    props.turn = { id: -3, user_id: 6, amount: 0, billing_status: 'settled', capture_status: 'missing',
      result: 'success', attempt_count: 2, status_code: null }
    assert.equal(state.metadata.value['会话采集'], '未采集到会话详情')
    assert.equal(state.metadata.value['调用结果'], '成功')
    assert.equal(state.metadata.value['HTTP 状态'], '未记录')
    assert.equal(state.metadata.value['尝试次数'], 2)
    assert.equal(state.metadata.value['消费金额（元）'], '0.00')
  }
}

const dateRange = load(fs.readFileSync(new URL('../src/utils/date-range.ts', import.meta.url), 'utf8'))
assert.deepEqual({ ...dateRange.resolveDateRange() }, { start: '', end: '', days: 0, error: '', valid: true })
assert.equal(dateRange.resolveDateRange({ days: 'custom', start: '', end: '' }).error, '')
assert.ok(dateRange.resolveDateRange({ days: 'custom', start: '2026-10-01' }).error)
const aggregate = load(fs.readFileSync(new URL('../src/views/dashboard/overview/aggregate.ts', import.meta.url), 'utf8'),
  name => name === '@/utils/date-range' ? dateRange : require(name))
const dashboard = aggregate.aggregateDashboard([
  { day: '2026-11-12', user: '10', model: 'model-a', count: 3, success: 1, failures: 1, unknown: 1,
    attempts: 4, missingCapture: 2, tokens: 12, inputTokens: 10, outputTokens: 2,
    quota: 0.06045, latencySum: 1500, latencyCount: 1 },
], { scope: 'org', days: 7, anchor: '2026-11-13' })
assert.equal(dashboard.total.count, 3)
assert.equal(dashboard.total.success, 1)
assert.equal(dashboard.total.failures, 1)
assert.equal(dashboard.total.unknown, 1)
assert.equal(dashboard.total.attempts, 4)
assert.equal(dashboard.total.missingCapture, 2)
assert.equal(dashboard.total.quota, 0.06045)
const oldRow = { day: '2025-01-01', user: '10', model: 'model-a', count: 2, success: 2, tokens: 8,
  quota: 0.1, latencySum: 1000, latencyCount: 2 }
const recentRow = { ...oldRow, day: '2026-11-13', count: 1 }
const allDates = aggregate.aggregateDashboard([oldRow, recentRow], { scope: 'org', anchor: '2026-11-13' })
assert.equal(allDates.total.count, 3)
assert.equal(allDates.start, '2025-01-01')
assert.equal(allDates.series[0].count, 2)
assert.equal(allDates.total.rpm, 3 / (allDates.days * 1440))
const selectedDates = aggregate.aggregateDashboard([oldRow, recentRow], { scope: 'org', days: 7, anchor: '2026-11-13' })
assert.equal(selectedDates.total.count, 1)
const { descriptor } = parse(fs.readFileSync(new URL('../src/views/dashboard/overview/index.vue', import.meta.url), 'utf8'))
const script = compileScript(descriptor, { id: 'dashboard-request-check' })
assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'overview.vue',
  id: 'dashboard-request-check', compilerOptions: { bindingMetadata: script.bindings } }).errors, [])
console.log('Conversation/dashboard SFCs, precise settlement, capture gaps, request/attempt counts and unknown-result checks passed.')
