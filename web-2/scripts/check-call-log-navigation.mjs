// Run from web-2: node scripts/check-call-log-navigation.mjs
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
const store = vue.reactive({ userInfo: { roles: [] }, perms: ['key:view', 'key:manage'], menus: [] })
const route = vue.reactive({ query: {} })
const pushed = [], opened = [], requests = []
const router = {
  getRoutes: () => ['/gateway/conversation-log', '/gateway/key'].map(path => ({ path, name: path })),
  push: location => { pushed.push(location); return Promise.resolve() },
  resolve: location => ({ href: `/base${location.path}?${new URLSearchParams(location.query)}` }),
  replace: async ({ query }) => { route.query = query },
}
const dashboard = {
  scope: vue.ref('org'), model: vue.ref('all'),
  data: vue.ref({ start: '2026-11-05', end: '2026-11-11', modelRows: [], userRows: [], series: [] }),
  userNames: vue.ref(new Map()), modelOptions: vue.ref([]),
  preset: vue.ref(7), customStart: vue.ref(''), customEnd: vue.ref(''), chart: vue.ref('count'),
}
const api = { gateway: { conversationLogList: async query => {
  requests.push(query); return { items: [], total: 0, can_manage: true }
} } }
const cache = new Map()
const components = new Map()
function load(filename) {
  if (cache.has(filename)) return cache.get(filename)
  let source = fs.readFileSync(filename, 'utf8')
  if (filename.endsWith('.vue')) {
    const { descriptor, errors } = parse(source, { filename })
    assert.deepEqual(errors, [])
    const script = compileScript(descriptor, { id: 'call-log-navigation' })
    const template = compileTemplate({ source: descriptor.template.content, filename, id: 'call-log-navigation',
      compilerOptions: { bindingMetadata: script.bindings } })
    assert.deepEqual(template.errors, [])
    components.set(filename, descriptor)
    source = script.content
  }
  const localRequire = name => {
    if (/\.(png|jpe?g|svg)$/.test(name)) return { default: '/default-avatar.png' }
    if (name === 'vue') return { ...vue, onMounted() {}, onBeforeUnmount() {} }
    if (name === 'vue-router') return { useRouter: () => router, useRoute: () => route }
    if (name === '@/store/modules/user') return { useUserStore: () => store }
    if (name === '@/permission') return { hasPermission: code => store.perms.includes(code) }
    if (name === 'ant-design-vue') return { message: { info() {}, success() {}, error() {} } }
    if (name === 'dayjs') return { default: require(name) }
    if (name === '@/api/') return { default: api }
    if (name === './useDashboard') return { useDashboard: () => dashboard }
    if (name === './dashboardIcons') return { dashboardIcons: {} }
    if (name === './useGatewayDialog') return { useGatewayDialog() {} }
    if (name.endsWith('.vue') || name.startsWith('@/components/')) return {}
    if (name.startsWith('@/') || name.startsWith('.')) {
      const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : path.resolve(path.dirname(filename), name)
      return load(candidate + (path.extname(candidate) ? '' : '.ts'))
    }
    return require(name)
  }
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(source.replaceAll('import.meta.env', '({})'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: mod.exports, module: mod, require: localRequire, URL, URLSearchParams,
    location: { origin: 'http://localhost' }, window: { open: (...args) => opened.push(args) },
    setTimeout: () => 1, clearTimeout() {},
  }, { filename })
  cache.set(filename, mod.exports)
  return mod.exports
}
const effect = vue.effectScope()
const setup = relative => effect.run(() => load(path.join(root, relative)).default.setup({}, { expose() {}, emit() {} }))
const { useConversationLogNavigation } = load(path.join(root, 'hooks/useConversationLogNavigation.ts'))
const nav = effect.run(useConversationLogNavigation)
const grantMenu = () => { store.menus = [{ path: '/gateway', children: [{ path: 'conversation-log' }, { path: 'key' }] }] }
for (const [perms, menus, roles, allowed] of [
  [[], false, [], false],
  [['gw:conv:manage'], true, [], false],
  [['gw:conv:view'], false, [], false],
  [[], true, [], false],
  [['gw:conv:view'], true, [], true],
  [[], false, [{ value: 'admin' }], true],
]) {
  store.perms = ['key:view', 'key:manage', ...perms]; store.userInfo.roles = roles; store.menus = []
  if (menus) grantMenu()
  assert.equal(!!nav.canViewCallLogs.value, allowed)
  const before = pushed.length
  nav.openCallLogs({ model_name: 'deepseek-v4-pro' })
  assert.equal(pushed.length - before, allowed ? 1 : 0)
}
store.userInfo.roles = []; store.perms = ['key:view', 'key:manage', 'gw:conv:view']; grantMenu()
store.menus[0].children[0].meta = { hideInMenu: true }
assert.equal(!!nav.canViewCallLogs.value, false, 'hidden log menu does not expose shortcuts')
grantMenu()
const model = setup('views/gateway/service/model-panel.vue')
const account = setup('views/gateway/account/index.vue')
const key = setup('views/gateway/key/index.vue')
const overview = setup('views/dashboard/overview/index.vue')
model.openLogs({ displayName: 'deepseek-v4-pro' })
assert.equal(pushed.at(-1).query.model_name, 'deepseek-v4-pro')
assert.equal(pushed.at(-1).query.scope, 'self')
const beforeOrgPush = pushed.length, beforeOrgOpen = opened.length
assert.equal(account.canViewCallLogs.value, false, 'employee logs require organization log access')
assert.equal(overview.canViewCallLogs.value, false, 'organization overview requires organization log access')
account.openCallLogs({ id: 10 }); overview.goLogs('deepseek-v4-pro')
key.mode.value = 'admin'
assert.equal(key.canViewCallLogs.value, false, 'key management does not grant organization logs')
key.goToLogs({ name: 'other-user-key', userId: 12 })
nav.openCallLogs({ platform_user_id: '12' })
assert.equal(pushed.length, beforeOrgPush); assert.equal(opened.length, beforeOrgOpen)
store.perms.push('gw:conv:manage')
assert.equal(account.canViewCallLogs.value, true)
assert.equal(overview.canViewCallLogs.value, true)
assert.equal(key.canViewCallLogs.value, true)
key.mode.value = 'self'
account.openCallLogs({ id: 10 })
assert.match(opened.at(-1)[0], /platform_user_id=10/)
assert.match(opened.at(-1)[0], /scope=org/)
assert.match(opened.at(-1)[0], /^\/base\/gateway\/conversation-log\?/)
key.goToLogs({ name: '默认密钥', isDefault: true, userId: 10 })
assert.equal(pushed.at(-1).query.token_name, 'sys-default')
assert.equal(pushed.at(-1).query.platform_user_id, '10')
assert.equal(pushed.at(-1).query.scope, 'self')
key.mode.value = 'admin'
key.goToLogs({ name: 'A&B + 测试 Key', userId: 12 })
assert.equal(pushed.at(-1).query.token_name, 'A&B + 测试 Key')
assert.equal(pushed.at(-1).query.scope, 'org')
dashboard.model.value = 'different-model'
overview.goLogs('deepseek-v4-pro')
const modelQuery = pushed.at(-1).query
assert.equal(modelQuery.model_name, 'deepseek-v4-pro', 'clicked model takes priority over current filter')
assert.equal(modelQuery.start, '2026-11-05'); assert.equal(modelQuery.end, '2026-11-11')
overview.goLogs('10', false, true)
assert.equal(pushed.at(-1).query.platform_user_id, '10')
assert.equal(pushed.at(-1).query.model_name, 'different-model')
dashboard.scope.value = 'self'
overview.goLogs('', true)
assert.equal(pushed.at(-1).query.result, 'failure'); assert.equal(pushed.at(-1).query.scope, 'self')

// L05 uses the target Key menu and personal permission, independently of source model permissions.
for (const [perms, keyMenu, roles, allowed] of [
  [['gw:model:mine'], true, [], false],
  [['key:manage'], true, [], false],
  [['key:create'], true, [], false],
  [['key:view'], false, [], false],
  [['key:view'], true, [], true],
  [[], false, [{ value: 'admin' }], true],
]) {
  store.perms = perms; store.userInfo.roles = roles
  store.menus = keyMenu ? [{ path: '/gateway', children: [{ path: 'key' }] }] : []
  assert.equal(model.canViewKeys.value, allowed)
  const before = pushed.length
  model.goKeys()
  assert.equal(pushed.length - before, allowed ? 1 : 0)
  if (allowed) assert.equal(pushed.at(-1).path, '/gateway/key')
}
store.userInfo.roles = []; store.perms = ['key:view']
store.menus = [{ path: '/gateway', children: [{ path: 'key', meta: { hideInMenu: true } }] }]
assert.equal(model.canViewKeys.value, false)
grantMenu(); assert.equal(model.canViewKeys.value, true)
store.perms = []; assert.equal(model.canViewKeys.value, false)
const beforeKeyRevoke = pushed.length; model.goKeys(); assert.equal(pushed.length, beforeKeyRevoke)
store.perms = ['key:view', 'key:manage', 'gw:conv:view', 'gw:conv:manage']
store.menus = []
const beforeMenuRemoval = pushed.length
overview.goLogs('hidden')
assert.equal(pushed.length, beforeMenuRemoval, 'stale registered route does not bypass menu removal')
grantMenu()
store.perms = ['key:view', 'key:manage']
const deniedPush = pushed.length, deniedOpen = opened.length
model.openLogs({ displayName: 'hidden' }); account.openCallLogs({ id: 10 })
key.goToLogs({ name: 'hidden', userId: 10 }); overview.goLogs('hidden')
assert.equal(pushed.length, deniedPush); assert.equal(opened.length, deniedOpen)
for (const state of [model, account, key, overview]) assert.equal(!!state.canViewCallLogs.value, false)

// Verify the destination applies route filters to the first API request and to reused pages.
route.query = { ...modelQuery }
const logs = setup('views/gateway/conversation-log/index.vue')
await logs.load()
assert.equal(logs.filters.model, 'deepseek-v4-pro')
assert.equal(requests.at(-1).model_name, 'deepseek-v4-pro')
assert.equal(requests.at(-1).start_timestamp, Date.parse('2026-11-05T00:00:00+08:00') / 1000)
assert.equal(requests.at(-1).end_timestamp, Date.parse('2026-11-11T23:59:59+08:00') / 1000)
assert.ok(logs.modelOptions.value.some(option => option.value === 'deepseek-v4-pro'))
route.query = { model_name: 'another-model', token_name: 'A&B + 测试 Key', platform_user_id: '12', scope: 'org', result: 'failure' }
await vue.nextTick(); await logs.load()
assert.equal(logs.filters.model, 'another-model')
assert.equal(requests.at(-1).model_name, 'another-model')
assert.equal(requests.at(-1).platform_user_id, 12)
assert.equal(requests.at(-1).token_name, 'A&B + 测试 Key')
assert.equal(requests.at(-1).result, 'failure')
assert.equal(requests.at(-1).start_timestamp, undefined, 'without a chosen range, include all dates')
assert.equal(requests.at(-1).end_timestamp, undefined)
// All three stream options must trigger the matching query, including an explicit false.
logs.page.value = 3
for (const [selection, expected] of [['true', true], ['false', false], ['', undefined]]) {
  logs.filters.stream = selection
  await vue.nextTick(); await logs.load()
  assert.equal(logs.page.value, 1)
  if (expected === undefined) assert.equal(Object.hasOwn(requests.at(-1), 'is_stream'), false)
  else assert.equal(requests.at(-1).is_stream, expected)
  assert.equal(requests.at(-1).model_name, 'another-model')
  assert.equal(requests.at(-1).result, 'failure')
}
for (const [filename, descriptor] of components) {
  if (/[\\/]conversation-log[\\/]index\.vue$/.test(filename)) continue
  const buttons = descriptor.template.content.match(/<button\b[^>]*@click="(?:openLogs|openCallLogs|goToLogs|goLogs)\([^>]*>/g) ?? []
  assert.ok(buttons.length > 0, `${filename} has a checked navigation entry`)
  for (const button of buttons) assert.match(button, /v-if="canViewCallLogs"/)
}
const modelTemplate = components.get(path.join(root, 'views/gateway/service/model-panel.vue')).template.content
assert.match(modelTemplate, /<button\b[^>]*v-if="canViewKeys"[^>]*@click="goKeys"/)
effect.stop()
console.log('PASS: L01-L05 target menu/view permissions, separate self/org scopes, super admin, revoked permissions, Key shortcut, all query parameters, initial and reused-page filters; five SFCs compile.')
