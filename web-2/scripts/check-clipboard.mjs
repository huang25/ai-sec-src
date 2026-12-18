// Run from web-2: node scripts/check-clipboard.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { ref } from 'vue'

const source = fs.readFileSync(new URL('../src/utils/clipboard.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
function fixture({ modern = 'missing', fallback = true, dialog = false } = {}) {
  const calls = { modern: 0, legacy: 0, copied: '', removed: false, restoredFocus: false, restoredSelection: false, appended: '' }
  class Element {}
  const container = { appendChild(element) { calls.appended = 'dialog'; textarea = element } }
  const focused = new Element()
  focused.closest = () => dialog ? container : null
  focused.focus = () => { calls.restoredFocus = true }
  let textarea
  const savedRange = {}
  const selection = { rangeCount: 1, getRangeAt: () => ({ cloneRange: () => savedRange }),
    removeAllRanges() {}, addRange(range) { calls.restoredSelection = range === savedRange } }
  const document = {
    activeElement: focused, getSelection: () => selection,
    body: { appendChild(element) { calls.appended = 'body'; textarea = element } },
    createElement(name) {
      assert.equal(name, 'textarea')
      return { style: {}, value: '', focus() {}, select() {}, setSelectionRange(start, end) {
        assert.equal(start, 0); assert.equal(end, this.value.length)
      }, remove() { calls.removed = true } }
    },
    execCommand(command) {
      calls.legacy++; assert.equal(command, 'copy'); calls.copied = textarea.value
      if (fallback === 'throw') throw new Error('copy blocked')
      return fallback
    },
  }
  const navigator = modern === 'missing' ? {} : { clipboard: { async writeText(text) {
    calls.modern++
    if (modern === 'reject') throw new Error('NotAllowedError')
    calls.copied = text
  } } }
  const mod = { exports: {} }
  vm.runInNewContext(code, { exports: mod.exports, module: mod, navigator, document, HTMLElement: Element })
  return { copy: mod.exports.copyToClipboard, calls }
}
const text = 'http://192.168.1.93:8080/gateway/v1\n模型配置示例'
const modern = fixture({ modern: 'ok' })
await modern.copy(text)
assert.equal(modern.calls.modern, 1); assert.equal(modern.calls.legacy, 0); assert.equal(modern.calls.copied, text)
for (const options of [{}, { dialog: true }, { modern: 'reject' }]) {
  const f = fixture(options)
  await f.copy(text)
  assert.equal(f.calls.legacy, 1); assert.equal(f.calls.copied, text)
  assert.equal(f.calls.removed, true); assert.equal(f.calls.restoredFocus, true); assert.equal(f.calls.restoredSelection, true)
  assert.equal(f.calls.appended, options.dialog ? 'dialog' : 'body')
}
for (const fallback of [false, 'throw']) {
  const f = fixture({ fallback })
  await assert.rejects(f.copy(text))
  assert.equal(f.calls.removed, true); assert.equal(f.calls.restoredFocus, true)
}
console.log('PASS: Clipboard API, HTTP fallback, permission rejection fallback, dialog focus, multiline content, cleanup and failure propagation.')

// Exercise the actual settings handlers with no Clipboard API, including the secret dialog.
const settingsSource = fs.readFileSync(new URL('../src/views/account/settings.vue', import.meta.url), 'utf8')
const { descriptor, errors } = parse(settingsSource, { filename: 'settings.vue' })
assert.deepEqual(errors, [])
const script = compileScript(descriptor, { id: 'settings-clipboard-check' })
const template = compileTemplate({
  source: descriptor.template.content, filename: 'settings.vue', id: 'settings-clipboard-check',
  compilerOptions: { bindingMetadata: script.bindings },
})
assert.deepEqual(template.errors, [])
assert.equal(settingsSource.includes('navigator.clipboard'), false)
assert.equal(/\bcopyable\b/.test(descriptor.template.content), false, 'settings must use checked copy results instead of implicit component copying')
for (const binding of [
  'handleCopyConfig', 'handleCopySecretConfig',
  'handleCopyText(status?.mcpServiceUrl)', 'handleCopyText(secretResult?.mcpServiceUrl)', 'handleCopyText(secretResult?.secret)',
]) assert.ok(descriptor.template.content.includes(`@click="${binding}"`), `${binding} must be wired to a copy button`)
const settingsCode = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
function settingsFixture(options) {
  const clipboard = fixture(options)
  const messages = { success: [], error: [] }
  const mod = { exports: {} }
  vm.runInNewContext(settingsCode, {
    exports: mod.exports, module: mod,
    require(name) {
      if (name === 'vue') return { defineComponent: value => value, ref, onMounted() {} }
      if (name === '@/utils/clipboard') return { copyToClipboard: clipboard.copy }
      if (name === 'ant-design-vue') return { message: {
        success: value => messages.success.push(value), error: value => messages.error.push(value),
      } }
      return {}
    },
  })
  const state = mod.exports.default.setup({}, { expose() {} })
  return { ...clipboard, messages, state }
}
for (const options of [{}, { dialog: true }, { modern: 'reject', dialog: true }]) {
  const f = settingsFixture(options)
  f.state.status.value = { mcpServiceUrl: 'http://example.test/mcp', configExample: text }
  f.state.secretResult.value = { secret: 'synthetic-test-secret', mcpServiceUrl: 'http://example.test/mcp', configExample: `${text}\nnew config` }
  for (const [action, expected] of [
    [() => f.state.handleCopyConfig(), text],
    [() => f.state.handleCopySecretConfig(), `${text}\nnew config`],
    [() => f.state.handleCopyText(f.state.status.value.mcpServiceUrl), 'http://example.test/mcp'],
    [() => f.state.handleCopyText(f.state.secretResult.value.mcpServiceUrl), 'http://example.test/mcp'],
    [() => f.state.handleCopyText(f.state.secretResult.value.secret), 'synthetic-test-secret'],
  ]) {
    await action()
    assert.equal(f.calls.copied, expected)
    assert.equal(f.state.copying.value, false)
  }
  assert.equal(f.messages.success.length, 5)
  assert.equal(f.messages.error.length, 0)
  const attempts = f.calls.legacy
  await f.state.handleCopyText(undefined)
  assert.equal(f.calls.legacy, attempts, 'empty values must not overwrite the clipboard')
  assert.equal(f.messages.success.length, 5)
}
for (const fallback of [false, 'throw']) {
  const f = settingsFixture({ fallback, dialog: true })
  f.state.status.value = { configExample: text }
  await f.state.handleCopyConfig()
  assert.equal(f.messages.success.length, 0, 'rejected copying must never report success')
  assert.equal(f.messages.error.length, 1)
  assert.equal(f.state.copying.value, false)
}
console.log('PASS: all five personal-settings copy actions, HTTP and dialog fallback, permission denial, empty content, and accurate success/failure feedback.')

// Prevent production page code from bypassing the shared compatibility path.
function checkConsumers(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory)
    if (entry.isDirectory()) checkConsumers(file)
    else if (/\.(vue|[cm]?[jt]sx?)$/.test(entry.name) && !file.pathname.endsWith('/utils/clipboard.ts')) {
      const content = fs.readFileSync(file, 'utf8')
      assert.equal(/navigator\s*(?:\?\.)?\.?\s*clipboard\s*(?:\?\.)?\.?\s*writeText\s*\(/.test(content), false, `use shared copyToClipboard in ${file.pathname}`)
      assert.equal(/document\.execCommand\(['"]copy['"]\)/.test(content), false, `use shared copyToClipboard in ${file.pathname}`)
    }
  }
}
checkConsumers(new URL('../src/', import.meta.url))
console.log('PASS: platform source uses the shared clipboard compatibility path.')
