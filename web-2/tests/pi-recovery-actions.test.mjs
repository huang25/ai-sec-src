import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { parse, compileScript } from 'vue/compiler-sfc'
import ts from 'typescript'
import { createRenderer, h, nextTick } from 'vue'

test('continue button respects permission and blocks duplicate clicks while retaining errors', async () => {
  const filename = new URL('../src/components/business/pi-recovery/PiRecoveryActions.vue', import.meta.url)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  const script = compileScript(descriptor, { id: 'recovery-actions', inlineTemplate: true })
  const generated = new URL(`./.pi-recovery-${process.pid}.mjs`, import.meta.url)
  await writeFile(generated, ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText)
  const renderer = createRenderer({
    createElement: type => ({ type, props: {}, children: [] }), createText: text => ({ text }), createComment: text => ({ comment: text }),
    setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
    parentNode: node => node.parent, nextSibling: () => null,
    patchProp: (node, key, previous, value) => { node.props[key] = value },
    insert: (node, parent) => { node.parent = parent; parent.children.push(node) },
    remove: node => { const index = node.parent?.children.indexOf(node); if (index >= 0) node.parent.children.splice(index, 1) },
  })
  const root = { children: [] }
  const find = (node, predicate) => predicate(node) ? node : node.children?.map(child => find(child, predicate)).find(Boolean)
  let app
  try {
    const Component = (await import(generated.href)).default
    const mount = props => { app?.unmount(); root.children = []; app = renderer.createApp({ render: () => h(Component, props) }); app.mount(root) }
    let calls = 0, release
    const resume = () => { calls++; return new Promise(resolve => { release = resolve }) }
    mount({ status: 'interrupted', available: true, permitted: false, resume })
    assert.equal(find(root, node => node.type === 'button'), undefined)
    mount({ status: 'interrupted', available: true, permitted: true, resume })
    const button = find(root, node => node.type === 'button')
    assert.ok(button)
    button.props.onClick(); button.props.onClick(); await nextTick()
    assert.equal(calls, 1)
    assert.equal(button.props.disabled, true)
    release(); await nextTick(); await nextTick()
    mount({ status: 'interrupted', available: false, permitted: true, reason: '工具结果需核对', resume })
    assert.equal(find(root, node => node.type === 'button'), undefined)
    assert.ok(find(root, node => node.text?.includes('工具结果需核对')))
    mount({ status: 'recovering', available: true, permitted: true, resume })
    assert.equal(find(root, node => node.type === 'button'), undefined)
    mount({ status: 'interrupted', available: true, permitted: true, resume: async () => { throw new Error('权限已撤销') } })
    await find(root, node => node.type === 'button').props.onClick(); await nextTick()
    assert.ok(find(root, node => node.props?.role === 'alert' && node.text?.includes('权限已撤销')))
    mount({ status: 'succeeded', available: false, permitted: false, canDeliver: true, delivery: resume, resume })
    assert.equal(find(root, node => node.type === 'button'), undefined)
    mount({ status: 'succeeded', available: false, permitted: false, deliveryPermitted: true, canDeliver: true, delivery: resume, resume })
    const delivery = find(root, node => node.type === 'button')
    assert.ok(delivery?.text?.includes('补交附件'))
    delivery.props.onClick(); delivery.props.onClick(); await nextTick()
    assert.equal(calls, 2)
    release(); await nextTick(); await nextTick()
  } finally { app?.unmount(); await rm(generated, { force: true }) }
})
