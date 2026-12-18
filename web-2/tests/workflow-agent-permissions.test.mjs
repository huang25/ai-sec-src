import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'

async function loadModule(path, dependencies) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  new Function('require', 'exports', compiled)(name => {
    if (name === 'vue') return vue
    if (name in dependencies) return dependencies[name]
    throw new Error(`Unexpected dependency: ${name}`)
  }, exports)
  return exports
}

test('run management alone enables all record actions, own-run execution stays scoped and revocation takes effect', async () => {
  const { usePiConsole } = await loadModule('../src/views/pi-workflows/usePiConsole.ts', {
    '@/api/backend/api/gateway': {}, '@/api/backend/api/piCatalog': {}, '@/utils/uuid': { createUuid: () => 'request' },
    '@/api/backend/api/piWorkflow': { mergePiEvents: (old, events) => [...old, ...events] },
  })
  const permissions = vue.reactive(['pi-workflow:run:manage'])
  const foreign = { id: 'run', userId: 20, status: 'interrupted', recovery: { canResume: true }, authorizationSnapshot: { allowOutputExport: true } }
  const calls = []
  const api = {
    resume: async id => calls.push(['resume', id]), rerun: async id => { calls.push(['rerun', id]); return { id: 'new-run' } },
    run: async id => ({ ...foreign, id, status: 'succeeded' }), runs: async () => ({ items: [], totalItems: 0 }),
    events: async () => [], artifacts: async () => [],
  }
  const scope = vue.effectScope()
  const pi = scope.run(() => usePiConsole({ has: p => permissions.includes(p), userId: () => 10 }, api))
  try {
    assert.equal(pi.canView.value, true)
    assert.equal(pi.canManage.value, false)
    assert.equal(pi.canCancel(foreign), true)
    assert.equal(pi.canManageRecovery.value, true)
    await pi.resume(foreign)
    assert.deepEqual(calls, [['resume', 'run']])
    assert.equal(pi.canWriteback.value, true)
    await pi.rerun({ ...foreign, status: 'failed' })
    assert.deepEqual(calls.at(-1), ['rerun', 'run'])
    permissions.splice(0, permissions.length, 'pi-workflow:view', 'pi-workflow:run')
    assert.equal(pi.canCancel(foreign), false)
    assert.equal(pi.canWriteback.value, false)
    assert.equal(pi.canCancel({ ...foreign, userId: 10 }), true)
    await pi.resume(foreign)
    assert.equal(calls.length, 2)
    permissions.splice(0, permissions.length, 'pi-workflow:view')
    assert.equal(pi.canResume.value, false)
    assert.equal(pi.canManageRecovery.value, false)
  }
  finally { scope.stop() }
})

test('course management bundles record actions while visible granular permissions and rule management remain separate', async () => {
  const user = vue.reactive({ userInfo: { roles: [] }, perms: ['agent-app:teaching:manage'] })
  const { useTeachingPermissions } = await loadModule('../src/views/agent-app/teaching/useTeachingPermissions.ts', {
    '@/store/modules/user': { useUserStore: () => user },
  })
  const p = useTeachingPermissions()
  for (const key of ['canView', 'canManage', 'canEvaluate', 'canEdit', 'canDelete', 'canSubmit', 'canExport', 'canLog', 'canResume'])
    assert.equal(p[key].value, true, key)
  assert.equal(p.canRule.value, false)
  user.perms = ['agent-app:teaching:list', 'agent-app:teaching:evaluate']
  assert.equal(p.canEvaluate.value, true)
  assert.equal(p.canResume.value, true)
  for (const key of ['canManage', 'canEdit', 'canDelete', 'canSubmit', 'canExport', 'canRule', 'canLog'])
    assert.equal(p[key].value, false, key)
  user.perms = ['agent-app:teaching:list', 'agent-app:teaching:export']
  assert.equal(p.canExport.value, true)
  assert.equal(p.canResume.value, false)
})
