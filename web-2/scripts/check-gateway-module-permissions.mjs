// Run from web-2: node scripts/check-gateway-module-permissions.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import ts from 'typescript'
import * as vue from 'vue'

const require = createRequire(import.meta.url)
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc')
const root = path.resolve('src')
const compiled = new Map()
const transpile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function sourceFor(filename) {
  if (compiled.has(filename)) return compiled.get(filename)
  let source = fs.readFileSync(filename, 'utf8')
  if (filename.endsWith('.vue')) {
    const { descriptor, errors } = parse(source, { filename })
    assert.deepEqual(errors, [])
    const script = compileScript(descriptor, { id: 'gateway-permissions' })
    const template = compileTemplate({ source: descriptor.template.content, filename, id: 'gateway-permissions',
      compilerOptions: { bindingMetadata: script.bindings } })
    assert.deepEqual(template.errors, [], `${filename} template compiles`)
    source = script.content
  }
  const output = transpile(source)
  compiled.set(filename, output)
  return output
}

function fixture(relative, permissions, roles = [], props = {}) {
  const store = vue.reactive({ userInfo: { roles: roles.map(value => ({ value })) }, perms: permissions })
  const calls = [], mounted = [], unmounted = [], modules = new Map()
  const notices = []
  let channelSaveResult = {}
  let failModels = false
  let failReplace = false
  const request = (name, fn = () => ({ items: [], total: 0 })) => async (...args) => {
    calls.push({ name, args }); return fn(...args)
  }
  const grantItems = Array.from({ length: 104 }, (_, i) => ({ modelId: i + 1, status: 'active' }))
  const api = {
    gateway: Object.fromEntries(['channelList', 'modelList', 'modelMine', 'employeeList', 'quotaAdjust',
      'quotaBatchAdjust', 'quotaJournal', 'quotaJournalAll', 'channelUpdate', 'channelCreate', 'modelUpdatePrice',
      'channelInfo', 'channelProbeModels', 'channelTestRemote', 'channelDeepTest'].map(name => [name, request(name,
        () => ['channelCreate', 'channelUpdate'].includes(name) ? channelSaveResult : { items: [], total: 0 })])),
    gwGrant: {
      gwGrantModels: request('grantModels', () => {
        if (failModels) throw new Error('model options unavailable')
        return { items: Array.from({ length: 103 }, (_, i) => ({
          id: i + 1, displayName: `model-${i}`, status: i === 102 ? 'disabled' : 'enabled',
        })) }
      }),
      gwGrantList: request('grantList', ({ page, pageSize }) => ({
        items: grantItems.slice((page - 1) * pageSize, page * pageSize), total: grantItems.length,
      })),
      gwGrantReplace: request('grantReplace', () => {
        if (failReplace) throw new Error('save failed')
        return {}
      }),
    },
  }
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename)
    const localRequire = name => {
      if (name === 'vue') return { ...vue, onMounted: fn => mounted.push(fn), onBeforeUnmount: fn => unmounted.push(fn) }
      if (name === '@/store/modules/user') return { useUserStore: () => store }
      if (name === '@/permission') return { hasPermission: code => store.perms.includes(code) }
      if (name === '@/api/') return { default: api }
      if (name === '@/hooks/useConversationLogNavigation') return { useConversationLogNavigation: () => ({ canViewCallLogs: vue.ref(false), canViewOrganizationCallLogs: vue.ref(false), openCallLogs() {} }) }
      if (name === './useGatewayDialog') return { useGatewayDialog() {} }
      if (name === 'ant-design-vue') return { message: Object.fromEntries(['info', 'warning', 'success', 'error'].map(type => [type, (...args) => notices.push({ type, args })])) }
      if (name === 'dayjs') return { default: require(name) }
      if (name.endsWith('.vue') || name.startsWith('@/components/')) return {}
      if (name.startsWith('@/') || name.startsWith('.')) {
        const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : path.resolve(path.dirname(filename), name)
        return load(candidate + (path.extname(candidate) ? '' : '.ts'))
      }
      return require(name)
    }
    const mod = { exports: {} }
    vm.runInNewContext(sourceFor(filename), { exports: mod.exports, module: mod, require: localRequire,
      setTimeout: () => 1, clearTimeout() {} }, { filename })
    modules.set(filename, mod.exports)
    return mod.exports
  }
  const scope = vue.effectScope()
  const state = scope.run(() => load(path.join(root, 'views/gateway', relative)).default.setup(props, { expose() {}, emit() {} }))
  return { state, store, calls, mount: () => Promise.all(mounted.map(fn => fn())), failModels: () => { failModels = true },
    notices, setChannelSaveResult: result => { channelSaveResult = result },
    failReplace: () => { failReplace = true },
    dispose() { unmounted.forEach(fn => fn()); scope.stop() } }
}

for (const [permissions, roles, expected] of [
  [[], [], []],
  [['gw:model:mine'], [], ['models']],
  [['gw:model:view'], [], ['manage']],
  [['gw:model:edit'], [], []],
  [['gw:channel:view'], [], ['channels']],
  [[], ['admin'], ['channels', 'manage', 'models']],
]) {
  const f = fixture('service/index.vue', permissions, roles, { initialTab: 'manage' })
  assert.deepEqual(Array.from(f.state.tabs.value, tab => tab.id), expected)
  assert.ok(expected.includes(f.state.active.value) || (!expected.length && f.state.active.value === null))
  f.state.switchTab('channels')
  assert.ok(expected.includes(f.state.active.value) || (!expected.length && f.state.active.value === null), 'tab switching checks permission')
  await f.state.preloadCounts()
  if (!expected.includes('manage')) assert.ok(!f.calls.some(call => call.name === 'modelList'))
  if (!expected.includes('channels')) assert.ok(!f.calls.some(call => call.name === 'channelList'))
  if (!expected.includes('models')) assert.ok(!f.calls.some(call => call.name === 'modelMine'))
  f.store.userInfo.roles = []; f.store.perms = []
  assert.equal(f.state.active.value, null, 'permission revocation leaves protected panels')
  f.dispose()
}
console.log('PASS: model tabs, readonly directory access, denied initial tab, admin and permission refresh')

for (const permissions of [[], ['gw:account:view']]) {
  const f = fixture('account/index.vue', permissions)
  await f.mount()
  assert.deepEqual(f.calls.map(call => call.name), permissions.length ? ['employeeList'] : [])
  await f.state.openGrant({ id: 1 }); f.state.openQuota({ id: 1 }); f.state.openHistory()
  await f.state.saveGrant(); await f.state.saveQuota(); await f.state.loadHistory()
  assert.equal(f.state.modal.value, '')
  assert.ok(!f.calls.some(call => call.name !== 'employeeList'), 'readonly access makes no protected action requests')
  f.dispose()
}

const grant = fixture('account/index.vue', ['gw:account:view', 'grant:view', 'grant:manage'])
await grant.mount()
assert.ok(!grant.calls.some(call => call.name === 'grantModels'), 'grant data loads only when needed')
await grant.state.openGrant({ id: 7 })
assert.equal(grant.state.modal.value, 'grant')
assert.equal(grant.state.grantIds.value.length, 103, 'full replacement preserves grants beyond the first page')
assert.deepEqual(Array.from(grant.state.missingGrantIds.value), [104], 'orphan grants are reported and excluded')
assert.ok(grant.state.grantModels.value.some(model => model.id === 103), 'existing disabled model remains visible')
assert.ok(grant.calls.some(call => call.name === 'grantModels'))
assert.ok(!grant.calls.some(call => call.name === 'modelList'), 'grant form does not depend on directory view')
await grant.state.saveGrant()
assert.equal(grant.calls.filter(call => call.name === 'grantReplace').length, 1)
assert.ok(!grant.calls.find(call => call.name === 'grantReplace').args[0].items.some(item => item.model_id === 104))
await grant.state.openGrant({ id: 7 })
grant.store.perms = ['gw:account:view', 'grant:view']
assert.equal(grant.state.modal.value, 'grant')
assert.equal(grant.state.canGrant.value, false, 'revoking manage leaves a readonly grant dialog')
await grant.state.saveGrant()
assert.equal(grant.calls.filter(call => call.name === 'grantReplace').length, 1, 'permission loss blocks saving')
grant.store.perms = ['gw:account:view', 'grant:view', 'grant:manage']
grant.failModels()
await grant.state.openGrant({ id: 7 })
await grant.state.saveGrant()
assert.equal(grant.calls.filter(call => call.name === 'grantReplace').length, 1, 'failed option loading cannot clear grants')
grant.dispose()

const failedGrant = fixture('account/index.vue', ['gw:account:view', 'grant:view', 'grant:manage'])
await failedGrant.state.openGrant({ id: 7 })
failedGrant.failReplace()
await failedGrant.state.saveGrant()
assert.equal(failedGrant.state.modal.value, 'grant', 'failed saves preserve the selection for retry')
failedGrant.dispose()

const legacyGrant = fixture('grant/index.vue', ['grant:view', 'grant:manage'])
legacyGrant.state.openConfig()
legacyGrant.state.configForm.value.subject_id = 7
await legacyGrant.state.loadCurrent()
assert.equal(legacyGrant.state.configForm.value.items.length, 103)
assert.equal(legacyGrant.state.missingGrantCount.value, 1)
assert.ok(legacyGrant.state.configForm.value.items.some(item => item.model_id === 103), 'disabled grants are preserved')
legacyGrant.failModels()
await legacyGrant.state.loadCurrent()
await legacyGrant.state.saveConfig()
assert.ok(!legacyGrant.calls.some(call => call.name === 'grantReplace'), 'failed legacy loads cannot replace grants')
legacyGrant.dispose()

const readonlyGrant = fixture('account/index.vue', ['gw:account:view', 'grant:view'])
await readonlyGrant.state.openGrant({ id: 7 })
assert.equal(readonlyGrant.state.modal.value, 'grant')
assert.equal(readonlyGrant.state.canGrant.value, false)
await readonlyGrant.state.saveGrant()
assert.ok(!readonlyGrant.calls.some(call => call.name === 'grantReplace'))
readonlyGrant.dispose()

const quota = fixture('account/index.vue', ['gw:account:view', 'gw:quota:adjust'])
quota.state.openQuota({ id: 7 }); assert.equal(quota.state.modal.value, 'quota')
quota.state.quotaAmount.value = 1; quota.state.quotaReason.value = 'approved'
await quota.state.saveQuota()
assert.ok(quota.calls.some(call => call.name === 'quotaAdjust'))
quota.state.openHistory(); assert.equal(quota.state.modal.value, '', 'quota adjustment does not imply journal access')
quota.dispose()
const history = fixture('account/index.vue', ['gw:account:view', 'gw:quota:view'])
history.state.openHistory(); await vue.nextTick()
assert.ok(history.calls.some(call => call.name === 'quotaJournalAll'))
history.state.openQuota({ id: 7 }); assert.equal(history.state.modal.value, 'history')
history.dispose()
console.log('PASS: employee readonly, grant/quota/journal separation, minimal model options, complete grant list and failed-load protection')

for (const relative of ['service/channel-panel.vue', 'service/manage-panel.vue', 'grant/index.vue']) {
  const f = fixture(relative, [])
  if (relative.endsWith('channel-panel.vue')) {
    await f.state.openForm({}); await f.state.submitForm(); await f.state.probeModels(); await f.state.runRemoteTest()
    f.state.openStateToggle({ id: 1 }); f.state.openDelete({ id: 1 }); f.state.openTest({ id: 1 })
  } else if (relative.endsWith('manage-panel.vue')) {
    f.state.openPriceModal({ id: 1 }); await f.state.savePrice()
  } else {
    f.state.openConfig(); await f.state.saveConfig(); await f.state.confirmRevoke()
  }
  assert.equal(f.calls.length, 0, `${relative} blocks unauthorized actions`)
  f.dispose()
}
console.log('PASS: channel, model pricing and legacy grant action guards; five gateway SFCs compile')

const channelAlias = fixture('service/channel-panel.vue', ['gw:channel:create', 'gw:channel:edit'])
Object.assign(channelAlias.state.form, {
  name: 'mapped provider', base_url: 'https://provider.example', key: 'placeholder', modelNames: 'deepseek-v4-pro',
  mappings: [{ request_name: 'v4-pro', upstream_name: 'deepseek-v4-pro' }],
})
await vue.nextTick()
assert.deepEqual(Array.from(channelAlias.state.publishedModelNames.value), ['v4-pro'])
await channelAlias.state.runRemoteTest()
const testRequest = channelAlias.calls.find(call => call.name === 'channelTestRemote').args[0]
assert.equal(testRequest.model, 'v4-pro')
assert.deepEqual(JSON.parse(testRequest.model_mapping), { 'v4-pro': 'deepseek-v4-pro' })
assert.ok(channelAlias.state.remoteTestResult.value)
channelAlias.state.form.mappings[0].upstream_name = 'backup-v4'
await vue.nextTick()
assert.equal(channelAlias.state.remoteTestResult.value, null, 'changing mapping invalidates the old prediction result')
channelAlias.state.form.mappings[0].upstream_name = 'deepseek-v4-pro'
await channelAlias.state.submitForm()
const createRequest = channelAlias.calls.find(call => call.name === 'channelCreate').args[0]
assert.equal(createRequest.models, 'v4-pro')
assert.deepEqual(JSON.parse(createRequest.model_mapping), { 'v4-pro': 'deepseek-v4-pro' })
channelAlias.state.form.modelNames = ''
await channelAlias.state.submitForm()
assert.equal(channelAlias.calls.filter(call => call.name === 'channelCreate').length, 2, 'mapping-only channels can be saved')
channelAlias.state.form.mappings.push({ request_name: 'v4-pro', upstream_name: 'other' })
await channelAlias.state.submitForm()
assert.equal(channelAlias.calls.filter(call => call.name === 'channelCreate').length, 2, 'duplicate alias names block saving')
channelAlias.state.form.mappings = [{ request_name: 'a', upstream_name: 'b' }, { request_name: 'b', upstream_name: 'a' }]
await channelAlias.state.submitForm()
assert.equal(channelAlias.calls.filter(call => call.name === 'channelCreate').length, 2, 'cycles block saving')
channelAlias.state.editingId.value = 4
channelAlias.state.originalMappingNames.value = ['v4-pro']
channelAlias.state.form.modelNames = 'v4-pro'
channelAlias.state.form.mappings = [{ request_name: 'renamed-v4', upstream_name: 'deepseek-v4-pro' }]
assert.deepEqual(Array.from(channelAlias.state.publishedModelNames.value), ['renamed-v4'], 'renaming the mapping does not leave the old alias as a direct model')
await channelAlias.state.submitForm()
assert.equal(channelAlias.calls.find(call => call.name === 'channelUpdate').args[1].models, 'renamed-v4')
channelAlias.dispose()

for (const editingId of [null, 4]) {
  const f = fixture('service/channel-panel.vue', ['gw:channel:create', 'gw:channel:edit'])
  Object.assign(f.state.form, {
    name: 'partial provider', base_url: 'https://provider.example', key: 'placeholder',
    modelNames: '', mappings: [{ request_name: 'v4-pro', upstream_name: 'upstream' }],
  })
  f.state.editingId.value = editingId
  f.state.formVisible.value = true
  f.setChannelSaveResult({ id: 4, model_sync: { status: 'incomplete', failures: [{ model: 'v4-pro', message: '计价服务不可用' }] } })
  await f.state.submitForm()
  assert.equal(f.state.formVisible.value, false, 'saved channels close the editor instead of inviting duplicate creation')
  assert.ok(f.notices.some(notice => notice.type === 'warning' && /渠道已保存.*同步未完成.*v4-pro.*计价服务不可用/.test(String(notice.args[0]))), 'partial saves identify unfinished model pricing')
  assert.ok(!f.notices.some(notice => notice.type === 'success'), 'partial saves must not report complete success')
  f.dispose()
}

const pricing = fixture('service/manage-panel.vue', ['gw:model:edit'])
pricing.state.openPriceModal({ id: 8, displayName: 'v4-pro', price: { input_yuan: 2, output_yuan: 10, version: 'revision-1' } })
pricing.state.priceForm.inputYuan = 0
await pricing.state.savePrice()
const priceRequest = pricing.calls.find(call => call.name === 'modelUpdatePrice')
assert.equal(priceRequest.args[0].id, 8)
assert.equal(priceRequest.args[1].input_yuan, 0)
assert.equal(priceRequest.args[1].expected_version, 'revision-1', 'price saves carry the displayed version')
pricing.dispose()
console.log('PASS: public alias preview, prediction mapping, stale result invalidation, mapping-only save, invalid mapping guards and price versions')
