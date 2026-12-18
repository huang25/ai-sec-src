// Run from web-2: node scripts/check-gateway-key-permissions.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'

const require = createRequire(import.meta.url)
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc')
const directory = new URL('../src/views/gateway/key/', import.meta.url)
const transpile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
let compiled
for (const file of ['index.vue', 'key-dialog.vue']) {
  const { descriptor, errors } = parse(fs.readFileSync(new URL(file, directory), 'utf8'), { filename: file })
  assert.deepEqual(errors, [], `${file} must parse`)
  const script = compileScript(descriptor, { id: 'gateway-key-check' })
  const template = compileTemplate({
    source: descriptor.template.content, filename: file, id: 'gateway-key-check',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.deepEqual(template.errors, [], `${file} template must compile`)
  if (file === 'index.vue') compiled = transpile(script.content)
}

const settle = async () => { await Promise.resolve(); await vue.nextTick(); await Promise.resolve() }
function fixture(initialPermissions, initialRoles = []) {
  const permissions = vue.ref(initialPermissions)
  const userStore = vue.reactive({ userInfo: { roles: initialRoles.map(value => ({ value })) } })
  const mounted = []
  const unmounted = []
  const calls = { self: 0, admin: 0, models: 0, copied: 0 }
  const pending = {}
  const defer = name => () => new Promise(resolve => { pending[name] = resolve })
  const api = {
    gwKey: {
      gwKeySelfList: async () => { calls.self++; return { items: [{ id: 1, name: 'own-key' }] } },
      gwKeyAdminList: () => { calls.admin++; return defer('admin')() },
      gwKeyAdminPlain: defer('plain'),
      gwKeyCreate: defer('create'),
      gwKeyUpdate: defer('update'),
      gwKeyRotate: defer('rotate'),
      gwKeySetQuota: defer('quota'),
    },
    gwGrant: { gwGrantEffective: async () => {
      calls.models++
      return { items: [{ effective: true, modelId: 1, displayName: 'model-a' }] }
    } },
  }
  const localRequire = path => {
    if (path === 'vue') return { ...vue, onMounted: fn => mounted.push(fn), onBeforeUnmount: fn => unmounted.push(fn) }
    if (path === 'vue-router') return { useRouter: () => ({ getRoutes: () => [] }) }
    if (path === '@/permission') return { hasPermission: code => permissions.value.includes(code) }
    if (path === '@/utils/clipboard') return { copyToClipboard: async () => { calls.copied++ } }
    if (path === '@/store/modules/user') return { useUserStore: () => userStore }
    if (path === '@/hooks/useConversationLogNavigation') return { useConversationLogNavigation: () => ({ canViewCallLogs: vue.ref(false), canViewOrganizationCallLogs: vue.ref(false), openCallLogs() {} }) }
    if (path === '@/api/') return { default: api }
    if (path === 'ant-design-vue') return { message: { success() {}, error() {}, warning() {}, info() {} } }
    if (path === 'dayjs') return { default: require(path) }
    if (path.startsWith('.') || path.startsWith('@/')) return {}
    return require(path)
  }
  const mod = { exports: {} }
  vm.runInNewContext(compiled, {
    exports: mod.exports, module: mod, require: localRequire,
    location: { origin: 'http://localhost' }, URL,
    navigator: { clipboard: { writeText: async () => { calls.copied++ } } },
  })
  const scope = vue.effectScope()
  const state = scope.run(() => mod.exports.default.setup({}, { expose() {} }))
  mounted.forEach(fn => fn())
  return { state, permissions, userStore, calls, pending, dispose() { unmounted.forEach(fn => fn()); scope.stop() } }
}

for (const [permissions, mode, self, admin] of [
  [[], null, 0, 0],
  [['key:view'], 'self', 1, 0],
  [['key:manage'], 'admin', 0, 1],
  [['key:view', 'key:manage'], 'self', 1, 0],
]) {
  const f = fixture(permissions)
  await settle()
  assert.equal(f.state.mode.value, mode)
  assert.equal(f.calls.self, self)
  assert.equal(f.calls.admin, admin)
  assert.equal(f.calls.models, self)
  if (!permissions.includes('key:manage')) { f.state.changeMode('admin'); assert.equal(f.calls.admin, 0) }
  if (!permissions.includes('key:view')) {
    f.state.changeMode('self')
    assert.equal(f.calls.self, 0)
    await f.state.openKeyDialog('create')
    assert.equal(f.state.keyDialogVisible.value, false)
  }
  if (!permissions.includes('key:create')) {
    await f.state.openKeyDialog('create')
    assert.equal(f.state.keyDialogVisible.value, false, 'personal view does not authorize creation')
  }
  f.dispose()
}
console.log('PASS: independent tab permissions and initial API request scope')

for (const permissions of [[], ['key:manage'], ['key:view'], ['key:view', 'key:manage']]) {
  const admin = fixture(permissions, ['admin'])
  await settle()
  assert.equal(admin.state.canViewSelf.value, true)
  assert.equal(admin.state.canManage.value, true)
  assert.equal(admin.state.canCreate.value, true)
  assert.equal(admin.state.mode.value, 'self')
  assert.equal(admin.calls.self, 1)
  assert.equal(admin.calls.models, 1)
  admin.state.changeMode('admin')
  assert.equal(admin.state.mode.value, 'admin')
  assert.equal(admin.calls.admin, 1)
  admin.pending.admin({ items: [] })
  await settle()
  admin.dispose()
}
const revokedAdmin = fixture([], ['admin'])
await settle()
revokedAdmin.state.changeMode('admin')
revokedAdmin.userStore.userInfo.roles = []
assert.equal(revokedAdmin.state.canViewSelf.value, false)
assert.equal(revokedAdmin.state.canManage.value, false)
assert.equal(revokedAdmin.state.mode.value, null)
revokedAdmin.pending.admin({ items: [{ id: 2, name: 'late-admin-key' }] })
await settle()
assert.equal(revokedAdmin.state.rows.value.length, 0)
revokedAdmin.dispose()
console.log('PASS: super admin sees and switches both tabs without explicit permissions; role revocation rejects stale responses')

const f = fixture(['key:view', 'key:manage'])
await settle()
f.state.changeMode('admin')
f.pending.admin({ items: [{ id: 2, name: 'other-user-key' }] })
await settle()
f.state.showDetails(f.state.rows.value[0])
const plain = f.state.copyPlain(f.state.rows.value[0])
const list = f.state.loadKeys()
f.permissions.value = ['key:view']
assert.equal(f.state.mode.value, 'self')
assert.equal(f.state.detailVisible.value, false)
assert.equal(f.state.detailTarget.value, null)
f.pending.admin({ items: [{ id: 3, name: 'late-admin-key' }] })
f.pending.plain({ key: 'late-secret', base_url: '/gateway/v1' })
await Promise.all([plain, list])
await settle()
assert.equal(f.state.rows.value[0].id, 1)
assert.equal(f.state.plainKey.value, '')
assert.equal(f.state.plainVisible.value, false)
assert.equal(f.calls.copied, 0)
f.permissions.value = []
assert.equal(f.state.mode.value, null)
assert.equal(f.state.rows.value.length, 0)
const requests = f.calls.self + f.calls.admin
await f.state.reload()
assert.equal(f.calls.self + f.calls.admin, requests)
f.permissions.value = ['key:manage']
assert.equal(f.state.mode.value, 'admin')
f.pending.admin({ items: [] })
await settle()
f.permissions.value = ['key:view']
assert.equal(f.state.mode.value, 'self')
await settle()
console.log('PASS: permission revocation/regrant and stale list/plain response handling')

f.permissions.value = ['key:view', 'key:create']
await f.state.openKeyDialog('create')
f.state.keyForm.value.name = 'test'
f.state.keyForm.value.unlimited = true
f.state.expiryDate.value = '2027-01-15'
assert.equal(f.state.keyForm.value.expires.format('YYYY-MM-DD'), '2027-01-15')
f.state.expiryDate.value = ''
assert.equal(f.state.keyForm.value.expires, undefined)
const created = f.state.submitKeyDialog()
f.pending.create({ key: 'created-key', models: ['model-a'], base_url: '/gateway/v1' })
await created
assert.equal(f.state.plainKey.value, 'created-key')
assert.equal(f.state.plainVisible.value, true)
await f.state.openKeyDialog('edit', { id: 1, name: 'test', modelNames: ['model-a'], unlimited: true })
const updated = f.state.submitKeyDialog()
f.pending.update({})
await updated
assert.equal(f.state.keyDialogVisible.value, false)
await f.state.openKeyDialog('rotate', { id: 1, name: 'test', modelNames: ['model-a'], unlimited: true })
const rotated = f.state.submitKeyDialog()
f.pending.rotate({ key: 'rotated-key', models: ['model-a'] })
await rotated
assert.equal(f.state.plainKey.value, 'rotated-key')
await f.state.openKeyDialog('create')
f.state.keyForm.value.name = ''
f.state.keyForm.value.unlimited = true
await f.state.submitKeyDialog()
assert.ok(f.state.keyFieldErrors.value.name)
f.state.keyForm.value.name = 'test'
const lateCreate = f.state.submitKeyDialog()
f.permissions.value = ['key:view']
f.pending.create({ key: 'late-personal-secret', models: [] })
await lateCreate
assert.equal(f.state.plainVisible.value, false)
assert.equal(f.state.plainKey.value, '')
f.dispose()
console.log('PASS: create/edit/rotate, inline validation, date binding, and creation permission revocation')

const helper = { exports: {} }
const helperSource = fs.readFileSync(new URL('../src/views/system/role/menu-permissions.ts', import.meta.url), 'utf8')
vm.runInNewContext(transpile(helperSource), { exports: helper.exports, module: helper })
const tree = [{ id: 10, children: [{ id: 20, children: [{ id: 30 }, { id: 31 }] }] }]
const resolve = selection => Array.from(helper.exports.resolveRoleMenuIds(selection, tree)).sort((a, b) => a - b)
assert.deepEqual(resolve({ checked: [30] }), [10, 20, 30])
assert.deepEqual(resolve({ checked: [31] }), [10, 20, 31])
assert.deepEqual(resolve([30, 31]), [10, 20, 30, 31])
assert.deepEqual(resolve([20]), [10, 20])
assert.deepEqual(resolve([]), [])
// Exercise the same cascade algorithm as Ant Design's Tree, including edit/save round trips.
const { convertDataToEntities } = require('ant-design-vue/lib/vc-tree/utils/treeUtil')
const { conductCheck } = require('ant-design-vue/lib/vc-tree/utils/conductUtil')
const { keyEntities } = convertDataToEntities(tree, { fieldNames: { key: 'id', title: 'name', children: 'children' } })
const levelEntities = new Map()
let maxLevel = 0
for (const entity of Object.values(keyEntities)) {
  maxLevel = Math.max(maxLevel, entity.level)
  if (!levelEntities.has(entity.level)) levelEntities.set(entity.level, new Set())
  levelEntities.get(entity.level).add(entity)
}
const cascade = (keys, checked = true) => conductCheck(keys, checked, keyEntities, maxLevel, levelEntities)
const sorted = keys => Array.from(keys).sort((a, b) => a - b)
const restored = ids => cascade(Array.from(helper.exports.getRoleMenuCheckedKeys(ids, tree)))
const save = state => resolve(state.checkedKeys)

const partial = restored([10, 20, 30])
assert.deepEqual(sorted(partial.checkedKeys), [30])
assert.deepEqual(sorted(partial.halfCheckedKeys), [10, 20])
assert.deepEqual(save(partial), [10, 20, 30], 'editing must not grant the sibling management button')

const all = cascade([10])
assert.deepEqual(sorted(all.checkedKeys), [10, 20, 30, 31], 'checking a parent grants its entire subtree')
assert.deepEqual(sorted(all.halfCheckedKeys), [])
assert.deepEqual(save(restored(save(all))), [10, 20, 30, 31])

const withoutManage = cascade(all.checkedKeys.filter(id => id !== 31), { checked: false, halfCheckedKeys: all.halfCheckedKeys })
assert.deepEqual(sorted(withoutManage.checkedKeys), [30])
assert.deepEqual(sorted(withoutManage.halfCheckedKeys), [10, 20])
assert.deepEqual(save(restored(save(withoutManage))), [10, 20, 30])

const cleared = cascade(all.checkedKeys.filter(id => id !== 10), { checked: false, halfCheckedKeys: all.halfCheckedKeys })
assert.deepEqual(save(cleared), [], 'unchecking a parent removes all descendant permissions')
assert.deepEqual(save(restored([])), [])
const standalone = [{ id: 50 }, { id: 60, children: [] }]
assert.deepEqual(Array.from(helper.exports.getRoleMenuCheckedKeys([50, 60], standalone)), [50, 60])
console.log('PASS: role parent/child cascade, partial authorization, and edit/save round trips')
