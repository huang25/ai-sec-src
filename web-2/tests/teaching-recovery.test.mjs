import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { parse, compileScript } from 'vue/compiler-sfc'
import ts from 'typescript'
import { createRenderer, h, nextTick } from 'vue'

const transpile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText

test('课程以任务状态为准，旧转写状态不覆盖失败、中断或恢复中', async () => {
  const source = await readFile(new URL('../src/views/agent-app/teaching/teaching-utils.ts', import.meta.url), 'utf8')
  const { teachingTaskStatus, teachingStateLabels } = await import(`data:text/javascript;base64,${Buffer.from(transpile(source)).toString('base64')}`)
  for (const status of ['failed', 'interrupted', 'recovering', 'done', 'running']) {
    for (const transcriptionStatus of ['failed', 'running', 'done']) {
      assert.equal(teachingTaskStatus({ status, transcriptionStatus }), status)
    }
  }
  assert.equal(teachingTaskStatus({ status: 'queued', awaitingReview: true }), 'awaiting_review')
  assert.equal(teachingStateLabels.interrupted, '已中断')
  assert.equal(teachingStateLabels.failed, '失败')
})

test('共用继续测评按钮遵守权限、防重复点击，不暴露恢复内部错误', async () => {
  const filename = new URL('../src/views/agent-app/teaching/TeachingResumeButton.vue', import.meta.url)
  const source = (await readFile(filename, 'utf8')).replace("import { Button, message } from 'ant-design-vue'", "const Button = 'button'; const message = globalThis.__teachingMessages")
  const { descriptor } = parse(source, { filename: filename.pathname })
  const script = compileScript(descriptor, { id: 'teaching-resume', inlineTemplate: true })
  const generated = new URL(`./.teaching-resume-${process.pid}.mjs`, import.meta.url)
  const notices = []
  globalThis.__teachingMessages = { success: text => notices.push(text), error: text => notices.push(text) }
  await writeFile(generated, transpile(script.content))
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
    mount({ available: true, permitted: false, resume })
    assert.equal(find(root, node => node.type === 'button'), undefined)
    mount({ available: false, permitted: true, resume })
    let button = find(root, node => node.type === 'button')
    assert.equal(button.props.disabled, true)
    await button.props.onClick()
    assert.equal(calls, 0)
    mount({ available: true, permitted: true, resume })
    button = find(root, node => node.type === 'button')
    assert.ok(find(button, node => node.text?.includes('继续测评')))
    const result = button.props.onClick()
    button.props.onClick()
    await nextTick()
    assert.equal(calls, 1)
    assert.equal(button.props.disabled, true)
    release(); await result; await nextTick()
    assert.equal(button.props.disabled, false)
    mount({ available: true, permitted: true, resume: async () => { throw new Error('PI runtime 没有持久检查点') } })
    await find(root, node => node.type === 'button').props.onClick()
    assert.match(notices.at(-1), /暂时无法继续测评/)
    assert.doesNotMatch(notices.join(''), /PI|runtime|检查点/)
  }
  finally {
    app?.unmount()
    delete globalThis.__teachingMessages
    await rm(generated, { force: true })
  }
})
