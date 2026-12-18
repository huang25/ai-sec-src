import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile, rm } from 'node:fs/promises'
import ts from 'typescript'
import { parse, compileScript } from 'vue/compiler-sfc'
import { createRenderer, h } from 'vue'
import { createRequire } from 'node:module'

const billingSource = await readFile(new URL('../src/views/gateway/conversation-log/billing.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(billingSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { formatCallAmount } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

async function loadTypeScript(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
}

test('employee call logs keep the selected employee and organization scope in the current tab', async () => {
  const path = new URL('../src/views/gateway/account/index.vue', import.meta.url)
  const { descriptor } = parse(await readFile(path, 'utf8'))
  const script = ts.createSourceFile('account.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const handler = script.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'openCallLogs')
  assert.ok(handler)
  const code = ts.transpileModule(handler.getText(script), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const calls = []
  const openCallLogs = new Function('navigateCallLogs', `${code}\nreturn openCallLogs`)((...args) => calls.push(args))
  openCallLogs({ id: 42 })
  assert.deepEqual(calls, [[{ platform_user_id: '42', scope: 'org' }]])
})

test('API Key editor shows duplicate names once under the field and other failures in the dialog', async () => {
  const read = path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const transpile = source => ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const load = (source, imports) => {
    const module = { exports: {} }
    new Function('require', 'module', 'exports', transpile(source))(name => imports[name], module, module.exports)
    return module.exports
  }
  const toasts = []
  const calls = []
  const message = { error: text => toasts.push(text) }
  let onResponse
  let response
  const requestModule = load((await read('utils/request.ts')).replace('import.meta.env.VITE_BASE_API_URL', "''"), {
    axios: { default: { create: () => ({
      interceptors: { request: { use() {} }, response: { use: handler => { onResponse = handler } } },
      request: config => { calls.push(config); return onResponse({ config, data: response }) },
    }) } },
    'lodash-es': { isString: value => typeof value === 'string' },
    'ant-design-vue': { message },
    '@/enums/httpEnum': { ResultEnum: { SUCCESS: 200 } },
  })
  const gwKey = load(await read('api/backend/api/gwKey.ts'), { '@/utils/request': requestModule })
  const { descriptor } = parse(await read('views/gateway/key/index.vue'))
  const script = ts.createSourceFile('keys.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const handler = script.statements.find(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => declaration.name.getText(script) === 'submitKeyDialog'))
  assert.ok(handler)

  const ref = value => ({ value })
  const payload = { name: 'duplicate', model_ids: [1], unlimited: true }
  const bindings = {
    Api: { gwKey }, message, keyFieldErrors: ref({}), dialogError: ref(''),
    keyDialogSaving: ref(false), mode: ref('self'), canViewSelf: ref(true), canCreate: ref(true), editorRequest: 1,
    modelsReady: ref(true), keyForm: ref({ ...payload, modelIds: [1] }), editingDefault: ref(false), keyPayload: () => payload,
    keyDialogMode: ref('create'), keyTarget: ref({ id: 7 }), disposed: false, localErrorOptions: { showErrorMsg: false },
  }
  const submit = new Function(...Object.keys(bindings), `${transpile(handler.getText(script))}\nreturn submitKeyDialog`)(...Object.values(bindings))
  const duplicate = '用途名称已存在，请换一个名称'
  for (const mode of ['create', 'edit', 'rotate']) {
    bindings.keyDialogMode.value = mode
    response = { code: 5009, message: duplicate }
    await submit()
    assert.equal(bindings.keyFieldErrors.value.name, duplicate)
    assert.equal(bindings.dialogError.value, '')
  }
  response = { code: 5001, message: '服务暂不可用' }
  await submit()
  assert.deepEqual(bindings.keyFieldErrors.value, {})
  assert.equal(bindings.dialogError.value, response.message)
  assert.equal(calls.length, 4)
  assert.ok(calls.every(call => call.showErrorMsg === false))
  assert.deepEqual(toasts, [])

  await assert.rejects(gwKey.gwKeyCreate(payload), /服务暂不可用/)
  assert.deepEqual(toasts, ['服务暂不可用'])
})

test('audit snapshots use channel names and omit platform/upstream user identifiers', async () => {
  const { auditSnapshot } = await loadTypeScript('../src/views/gateway/audit/presentation.ts')
  const text = auditSnapshot({ channelIds: [6], upstreamMap: { 6: 'deepseek-v4-pro' },
    userId: 1234, newapiUserId: 5678, platform_user_id: 91011, newapi_user_id: 121314,
    grants: [{ id: 151617, modelId: 181920, subject_id: 212223, modelName: 'deepseek-v4-pro', subjectName: '课程管理员' }],
    channelNames: { 6: '企业 DeepSeek' } }, 'model', { 6: '企业 DeepSeek' })
  assert.match(text, /企业 DeepSeek/)
  assert.match(text, /deepseek-v4-pro/)
  assert.match(text, /课程管理员/)
  assert.doesNotMatch(text, /1234|5678|91011|121314|151617|181920|212223|渠道 ID|用户 ID|"6"/)
})

test('MCP address and generated configuration follow the browser origin without changing credentials', async () => {
  const { mcpConnection } = await loadTypeScript('../src/utils/mcpConnection.ts')
  for (const origin of ['https://aisec.example.com:8090', 'http://192.168.1.93:8080', 'http://localhost:5173']) {
    for (const oldUrl of ['http://10.0.0.4:8080/mcp', 'http://nest-admin:7001/mcp']) {
      const original = { mcpServiceUrl: oldUrl, secret: 'unchanged-test-secret', configExample: JSON.stringify({
        mcpServers: { 'ai-sec': { url: oldUrl, headers: { Authorization: 'Bearer unchanged-test-secret' } },
          unrelated: { url: 'https://other.example/tools' } },
      }) }
      const result = mcpConnection(original, origin)
      assert.equal(result.mcpServiceUrl, `${origin}/mcp`)
      const config = JSON.parse(result.configExample)
      assert.equal(config.mcpServers['ai-sec'].url, result.mcpServiceUrl)
      assert.equal(config.mcpServers['ai-sec'].headers.Authorization, 'Bearer unchanged-test-secret')
      assert.equal(config.mcpServers.unrelated.url, 'https://other.example/tools')
      assert.equal(result.secret, original.secret)
      assert.equal(original.mcpServiceUrl, oldUrl)
    }
  }
})

test('operator identity displays the platform name without numeric user IDs', async () => {
  const filename = new URL('../src/components/basic/operator-identity/index.vue', import.meta.url)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  const script = compileScript(descriptor, { id: 'operator-identity', inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const mod = { exports: {} }
  new Function('require', 'exports', 'module', code)(createRequire(import.meta.url), mod.exports, mod)
  const root = { children: [] }
  const renderer = createRenderer({
    createElement: type => ({ type, props: {}, children: [] }), createText: text => ({ text }), createComment: () => ({}),
    setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
    parentNode: node => node.parent, nextSibling: () => null,
    patchProp: (node, key, previous, value) => { node.props[key] = value },
    insert: (node, parent) => { node.parent = parent; parent.children.push(node) }, remove: () => {},
  })
  const app = renderer.createApp({ render: () => h(mod.exports.default, { name: '张三', userId: 123456 }) })
  app.mount(root)
  const text = node => [node.text ?? '', node.props?.title ?? '', ...(node.children ?? []).map(text)].join(' ')
  assert.match(text(root), /张三/)
  assert.doesNotMatch(text(root), /123456|用户ID/)
  app.unmount()
})

test('rejected requests with no billed amount display a dash in lists, details and exports', () => {
  for (const status_code of [400, 401, 402, 403, 404, 429]) {
    assert.equal(formatCallAmount({ result: 'failure', status_code, amount: null, billing_status: 'missing' }), '—')
    assert.equal(formatCallAmount({ status_code, amount: null, billing_status: 'unavailable' }), '—')
  }
  assert.equal(formatCallAmount({ result: 'failure', status_code: null, upstream_status_code: 403, amount: null }), '—')
})

test('keeps recorded charges, zero amounts and real billing gaps visible', () => {
  assert.equal(formatCallAmount({ result: 'failure', status_code: 403, amount: 0.25 }), '0.25')
  assert.equal(formatCallAmount({ result: 'success', status_code: 200, amount: 0 }), '0.00')
  assert.equal(formatCallAmount({ result: 'success', status_code: 200, amount: null, billing_status: 'missing' }), '未获取到')
  assert.equal(formatCallAmount({ result: 'success', status_code: 200, amount: null, billing_status: 'unavailable' }), '暂不可用')
  assert.equal(formatCallAmount({ result: 'failure', status_code: 500, amount: null }), '未获取到')
  assert.equal(formatCallAmount({ status_code: null, amount: null }), '未获取到')
})

test('model channels show disabled providers and the enabled provider count', async () => {
  const filename = new URL('../src/views/gateway/service/model-channels.vue', import.meta.url)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  const script = compileScript(descriptor, { id: 'model-channels', inlineTemplate: true })
  const generated = new URL(`./.gateway-display-${process.pid}.mjs`, import.meta.url)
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
  const text = node => [node.text ?? '', ...(node.children ?? []).map(text)].join(' ')
  const find = (node, predicate) => predicate(node) ? node : node.children?.map(child => find(child, predicate)).find(Boolean)
  let app
  try {
    const Component = (await import(generated.href)).default
    const mount = model => { app?.unmount(); root.children = []; app = renderer.createApp({ render: () => h(Component, { model }) }); app.mount(root) }
    mount({ channels: [{ id: 1, name: 'primary', status: 1 }, { id: 2, name: 'manual', status: 2 }, { id: 3, name: 'automatic', status: 3 }] })
    assert.match(text(root), /primary（启用）/)
    assert.match(text(root), /manual（手动禁用）/)
    assert.match(text(root), /automatic（自动禁用）/)
    assert.match(text(root), /启用渠道 1 \/ 3/)
    assert.ok(find(root, node => node.text?.includes('自动禁用') && node.props?.class?.includes('danger-text')))
    mount({ channels: [{ id: 2, name: 'manual', status: 2 }] })
    assert.match(text(root), /启用渠道 0 \/ 1/)
    mount({ channelIds: [9], channel_names: ['unknown'] })
    assert.match(text(root), /unknown（状态未知）/)
  } finally { app?.unmount(); await rm(generated, { force: true }) }
})
