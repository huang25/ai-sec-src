import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyFailure, compareVersions, dependencySectionsChanged, isFailure, parseVersion, reachableFrom, relatedTestFiles, satisfies, scopeOfChanged, unitTestFiles } from './verify-policy.mjs'

test('版本比较按三段补零', () => {
  assert.deepEqual(parseVersion('v24.18'), [24, 18, 0])
  assert.equal(compareVersions('24.18.0', '22.19'), 1)
  assert.equal(compareVersions('22.19', '22.19.0'), 0)
  assert.equal(compareVersions('22.18.9', '22.19'), -1)
})

test('满足 engines 范围', () => {
  assert.equal(satisfies('24.18.0', '>=22.19'), true)
  assert.equal(satisfies('22.19.0', '>=22.19'), true)
  assert.equal(satisfies('22.18.9', '>=22.19'), false)
  assert.equal(satisfies('24.18.0', '>22.19'), true)
  assert.equal(satisfies('24.18.0', '<=24.18'), true)
  assert.equal(satisfies('24.18.1', '<=24.18'), false)
  assert.equal(satisfies('24.18.0', '>=22.19 <25'), true)
  assert.equal(satisfies('25.0.0', '>=22.19 <25'), false)
  assert.equal(satisfies('24.18.0', '*'), true)
})

test('不支持的范围语法直接报错，避免静默放行', () => {
  assert.throws(() => satisfies('24.18.0', '^22.19'), /不支持的版本范围/)
  assert.throws(() => satisfies('24.18.0', '~22.19'), /不支持的版本范围/)
})

test('strict 只把 SKIP 升级为失败', () => {
  assert.equal(isFailure('fail', false), true)
  assert.equal(isFailure('pass', false), false)
  assert.equal(isFailure('skip', false), false)
  assert.equal(isFailure('skip', true), true)
  assert.equal(isFailure('pass', true), false)
  // staged 无后端源码改动时 api:test 返回 pass 而非 skip，strict 下不误判失败
  assert.equal(isFailure('pass', true), false)
})

test('relatedTestFiles 只挑指定前缀下的源码，排除测试与构建产物', () => {
  const changed = [
    'nest-admin/src/modules/pi-tools/pi-tools.controller.ts',
    'nest-admin/src/modules/pi-tools/pi-tools.controller.spec.ts',
    'nest-admin/dist/main.js',
    'nest-admin/src/modules/pi-tools/tool-business-reference-data.args.ts',
    'web-2/src/api/backend/api/pharmacyMaterials.ts',
    'docs/tasks/2026-11-23-verify-tiered.md',
  ]
  assert.deepEqual(relatedTestFiles(changed, 'nest-admin/src/'), [
    'nest-admin/src/modules/pi-tools/pi-tools.controller.ts',
    'nest-admin/src/modules/pi-tools/tool-business-reference-data.args.ts',
  ])
})

test('scopeOfChanged 按子项目归类，纯文档改动不触发任何代码检查', () => {
  assert.deepEqual(scopeOfChanged(['docs/README.md', 'AGENTS.md']), { api: false, runtime: false, web: false })
  assert.deepEqual(
    scopeOfChanged(['nest-admin/src/a.ts', 'web-2/src/b.ts']),
    { api: true, runtime: false, web: true },
  )
})

test('unitTestFiles 取 test 脚本里 node --test 后面的测试文件', () => {
  const scripts = { test: 'node --test test/logger.test.mjs test/protocol.test.mjs', check: 'tsc --noEmit' }
  assert.deepEqual(unitTestFiles(scripts), ['test/logger.test.mjs', 'test/protocol.test.mjs'])
  // 选项的参数不会被当成测试文件
  assert.deepEqual(unitTestFiles({ test: 'node --test --test-reporter spec test/a.test.mjs' }), ['test/a.test.mjs'])
  // 不用 node --test 或没有 test 脚本时为空
  assert.deepEqual(unitTestFiles({ test: 'jest' }), [])
  assert.deepEqual(unitTestFiles({}), [])
  assert.deepEqual(unitTestFiles(undefined), [])
})

test('dependencySectionsChanged 只看依赖段，加脚本不算', () => {
  const before = JSON.stringify({ scripts: { dev: 'node src/worker.ts' }, dependencies: { bull: '^4.16.5' }, devDependencies: { typescript: '5.9.3' } })
  const scriptAdded = JSON.stringify({ scripts: { dev: 'node src/worker.ts', lint: 'eslint' }, dependencies: { bull: '^4.16.5' }, devDependencies: { typescript: '5.9.3' } })
  assert.equal(dependencySectionsChanged(before, scriptAdded), false)
  // 键的书写顺序不同但依赖相同
  assert.equal(dependencySectionsChanged(before, JSON.stringify({ devDependencies: { typescript: '5.9.3' }, dependencies: { bull: '^4.16.5' } })), false)
  const dependencyAdded = JSON.stringify({ dependencies: { bull: '^4.16.5', redis: '^5.0.0' } })
  assert.equal(dependencySectionsChanged(before, dependencyAdded), true)
  const versionBumped = JSON.stringify({ dependencies: { bull: '^5.0.0' } })
  assert.equal(dependencySectionsChanged(before, versionBumped), true)
  // 新文件、无法解析的一律按变了处理
  assert.equal(dependencySectionsChanged('', dependencyAdded), true)
  assert.equal(dependencySectionsChanged(before, 'not json'), true)
})

// ---- 失败归因 ---------------------------------------------------------------

const step = fields => ({ name: 'api:test', status: 'fail', code: 1, ...fields })

test('有测试、类型、lint 报错的失败是代码回归', () => {
  assert.equal(classifyFailure(step({ stdout: 'Tests: 1 failed, 30 passed, 31 total' })).kind, 'regression')
  assert.equal(classifyFailure(step({ stdout: 'Test Suites: 1 failed, 31 total' })).kind, 'regression')
  assert.equal(classifyFailure(step({ stdout: '✖ 判定逻辑 (0.1ms)' })).kind, 'regression')
  assert.equal(classifyFailure(step({ stdout: 'not ok 3 - 迁移脚本' })).kind, 'regression')
  assert.equal(classifyFailure(step({ stdout: "a.ts(12:5): error TS2322: Type 'string' is not assignable" })).kind, 'regression')
  assert.equal(classifyFailure(step({ stdout: '  12:5  error  Missing semicolon  semi' })).kind, 'regression')
})

test('内存不足、进程被杀、依赖不可达是环境问题，并带修法', () => {
  const heap = classifyFailure(step({ stderr: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', code: 134 }))
  assert.deepEqual(heap, {
    kind: 'env',
    reason: '内存不足、进程异常退出（退出码 134）',
    hint: '通常是内存不足或被系统终止；跑 npm run doctor 看本机资源',
  })
  const killed = classifyFailure(step({ code: null, signal: 'SIGKILL' }))
  assert.equal(killed.kind, 'env')
  assert.match(killed.reason, /进程被终止（SIGKILL）/)
  const disk = classifyFailure(step({ stderr: "npm error nospc ENOSPC: no space left on device, write" }))
  assert.equal(disk.kind, 'env')
  assert.equal(disk.reason, '磁盘空间不足')
  const network = classifyFailure(step({ stdout: 'connect ECONNREFUSED 192.168.1.93:5433' }))
  assert.equal(network.reason, '依赖服务不可达')
  assert.match(network.hint, /npm run doctor/)
})

test('测试失败与环境特征同时出现时算回归，但注明环境特征', () => {
  const result = classifyFailure(step({ stdout: 'Tests: 2 failed, 28 passed\nconnect ETIMEDOUT' }))
  assert.equal(result.kind, 'regression')
  assert.match(result.note, /依赖服务不可达/)
})

test('磁盘写满导致的用例失败归环境，而不是回归：应用在做事之前就拒绝了', () => {
  // 真实形态：恢复会话要求状态目录所在磁盘至少剩 512 MB，低于就拒绝，用例随之全部失败
  const full = classifyFailure(step({
    stdout: '✖ reopening a run rejects changes to its original model\n  Error: 恢复存储可用空间不足，请管理员释放空间后继续；历史数据保持保留\nℹ tests 42 | ℹ pass 30 | ℹ fail 12',
  }))
  assert.equal(full.kind, 'env')
  assert.equal(full.reason, '恢复存储所在磁盘空间不足')
  assert.match(full.hint, /512 MB/)
  const nospc = classifyFailure(step({ stdout: '✖ 写缓存失败\nfs.js:123 ENOSPC: no space left on device' }))
  assert.equal(nospc.kind, 'env')
  assert.equal(nospc.reason, '磁盘空间不足')
})

test('步骤自己说明了原因的不再推断（凭据扫描命中算回归）', () => {
  assert.deepEqual(classifyFailure(step({ known: 'regression', stdout: 'src/a.ts:12 疑似口令赋值' })), { kind: 'regression' })
  // 类型报错与内存特征同时出现：确实有东西坏了，算回归并注明环境特征
  const mixed = classifyFailure(step({ stdout: 'a.ts(1:1): error TS2322: x', stderr: 'FATAL ERROR: Reached heap limit' }))
  assert.equal(mixed.kind, 'regression')
  assert.match(mixed.note, /内存不足/)
})

test('看不出原因的失败归为未归类，不硬猜', () => {
  assert.deepEqual(classifyFailure(step({ stdout: 'something went wrong' })), { kind: 'unknown' })
  assert.deepEqual(classifyFailure(step({})), { kind: 'unknown' })
})

test('通过不算失败；SKIP 只在 strict 下算环境问题', () => {
  assert.deepEqual(classifyFailure(step({ status: 'pass' })), { kind: 'pass' })
  assert.deepEqual(classifyFailure(step({ status: 'skip', detail: 'nest-admin 未安装依赖' })), { kind: 'skip' })
  const skipped = classifyFailure(step({ status: 'skip', detail: 'nest-admin 未安装依赖' }), { strict: true })
  assert.equal(skipped.kind, 'env')
  assert.equal(skipped.reason, 'nest-admin 未安装依赖')
  assert.match(skipped.hint, /npm run install:all/)
})

test('reachableFrom 沿链接可达，多跳与环都不会漏判或死循环', () => {
  const edges = new Map([
    ['entry', ['a', 'b']],
    ['a', ['c']],
    ['c', ['a', 'd']],
    ['d', []],
    ['orphan', ['entry']],
  ])
  assert.deepEqual(reachableFrom('entry', edges), new Set(['entry', 'a', 'b', 'c', 'd']))
  assert.deepEqual(reachableFrom('entry', new Map()), new Set(['entry']))
})
