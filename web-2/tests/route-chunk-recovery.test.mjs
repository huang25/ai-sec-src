import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/router/router-guards.ts', import.meta.url), 'utf8')
const script = ts.transpileModule(source.replace(/^import .*\n/gm, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

function setup(fetch, stored = new Map()) {
  const calls = []
  const router = {
    beforeEach() {},
    afterEach() {},
    onError(handler) { this.onRouteError = handler },
    resolve(path) { return { href: `#${path}` } },
  }
  const window = {
    location: { origin: 'http://example.test', reload: () => calls.push('reload') },
    history: { replaceState: (_state, _title, href) => calls.push(href) },
    sessionStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  }
  const exports = {}
  new Function('exports', 'window', 'fetch', 'NProgress', 'message', 'console', script)(
    exports, window, fetch, { configure() {}, done() {} }, { warning: () => calls.push('warning') }, { error() {} },
  )
  exports.createRouterGuards(router, [])
  return { calls, report: error => router.onRouteError(error, { fullPath: '/team/files?tab=all#preview' }) }
}

const chunkUrl = 'http://example.test/assets/index-CLubsjdI.js'
const missingChunk = new TypeError(`Failed to fetch dynamically imported module: ${chunkUrl}`)

test('reloads at the intended route after a missing chunk and limits repeated reloads across page loads', async () => {
  const storage = new Map()
  const probe = async (url, options) => {
    assert.equal(String(url), chunkUrl)
    assert.equal(options.method, 'HEAD')
    assert.equal(options.cache, 'no-store')
    return { status: 404 }
  }
  const first = setup(probe, storage)
  await first.report(missingChunk)
  assert.deepEqual(first.calls, ['#/team/files?tab=all#preview', 'reload'])
  const reloaded = setup(probe, storage)
  await reloaded.report(missingChunk)
  assert.deepEqual(reloaded.calls, ['warning'])
})

test('prompts retry without reloading after a network failure or a reachable chunk', async () => {
  for (const probe of [async () => { throw new TypeError('offline') }, async () => ({ status: 200 })]) {
    const fixture = setup(probe)
    await fixture.report(missingChunk)
    assert.deepEqual(fixture.calls, ['warning'])
  }
})

test('leaves regular navigation errors alone and never probes a cross-origin chunk', async () => {
  let requests = 0
  const fixture = setup(async () => { requests++; return { status: 404 } })
  await fixture.report(new Error('navigation guard failed'))
  assert.deepEqual(fixture.calls, [])
  await fixture.report(new TypeError('Failed to fetch dynamically imported module: https://other.test/assets/index-CLubsjdI.js'))
  assert.deepEqual(fixture.calls, ['warning'])
  assert.equal(requests, 0)
})
