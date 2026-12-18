import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LEASE_EXPIRED_WARN_COUNT,
  apiEnvFiles,
  formatResult,
  hostPortFromUrl,
  judgeLeaseExpired,
  judgeMemory,
  judgeWorkerProcesses,
  loadEnvLayered,
  maskUrl,
  parseEnvFile,
  redact,
  summarize,
} from './doctor-checks.mjs'

test('parseEnvFile 支持注释、export、成对引号、行尾注释与值里的等号', () => {
  const text = [
    '# 注释',
    'DB_HOST=192.168.1.93',
    'export DB_PORT=5433',
    `DB_PASSWORD='p#ss=w d'`,
    'DB_DATABASE="nest_admin"',
    'APP_PORT=7001   # 端口',
    '   ',
    'NOT_AN_ASSIGNEMENT',
  ].join('\r\n')
  assert.deepEqual(parseEnvFile(text), {
    DB_HOST: '192.168.1.93',
    DB_PORT: '5433',
    DB_PASSWORD: 'p#ss=w d',
    DB_DATABASE: 'nest_admin',
    APP_PORT: '7001',
  })
})

test('loadEnvLayered 先加载者优先，process.env 覆盖文件', () => {
  const files = ['A=local\nB=local', 'A=dev\nB=dev\nC=dev', 'A=base\nC=base\nD=base']
  assert.deepEqual(loadEnvLayered(files, { B: 'shell', E: 'shell' }), {
    A: 'local',
    B: 'shell',
    C: 'dev',
    D: 'base',
    E: 'shell',
  })
  // 文件缺失（null）时跳过，不抛错
  assert.deepEqual(loadEnvLayered([null, 'A=base'], {}), { A: 'base' })
})

test('apiEnvFiles 与应用的加载顺序一致', () => {
  assert.deepEqual(apiEnvFiles(), ['.env.local', '.env.development', '.env'])
  assert.deepEqual(apiEnvFiles('test'), ['.env.local', '.env.test', '.env'])
})

test('maskUrl 去掉凭据与查询串，保留主机端口与路径', () => {
  assert.equal(maskUrl('redis://:secret-word@192.168.1.93:6379/1?password=x'), 'redis://192.168.1.93:6379/1')
  assert.equal(maskUrl('http://user:pw@127.0.0.1:7001/api?mode=fast#frag'), 'http://127.0.0.1:7001/api')
})

test('hostPortFromUrl 没写端口时用默认端口，解析失败返回 null', () => {
  assert.deepEqual(hostPortFromUrl('redis://h:6379', 1234), { host: 'h', port: 6379 })
  assert.deepEqual(hostPortFromUrl('http://h', 7001), { host: 'h', port: 7001 })
  assert.equal(hostPortFromUrl('not a url', 1), null)
})

test('redact 把口令与令牌替换为 ***，不处理过短的值', () => {
  // 伪造凭据一律用拼接构造，避免本文件自己触发凭据扫描
  const env = {
    DB_PASSWORD: 's3cr' + 'et-pass',
    PI_RUNTIME_REDIS_URL: 'redis://:redis-' + 'pw@192.168.1.93:6379/1',
    PI_RUNTIME_SERVICE_TOKEN: 'tok-' + 'abcdef',
    PI_RUNTIME_TASK_SECRET: 'ab',
  }
  const message = ['authentication failed for user "u"', env.PI_RUNTIME_REDIS_URL, env.DB_PASSWORD, env.PI_RUNTIME_SERVICE_TOKEN, 'ab'].join(' ')
  assert.equal(
    redact(message, env),
    'authentication failed for user "u" redis://:***@192.168.1.93:6379/1 *** *** ab',
  )
  assert.equal(redact('plain', {}), 'plain')
})

test('judgeMemory 低于 2GB 报警，否则正常', () => {
  assert.equal(judgeMemory(3 * 1024 ** 3).level, 'ok')
  const low = judgeMemory(0.5 * 1024 ** 3)
  assert.equal(low.level, 'warn')
  assert.match(low.detail, /0\.50 GB/)
})

test('judgeWorkerProcesses：0 个或多于 2 个报警，1 到 2 个正常', () => {
  assert.equal(judgeWorkerProcesses(0).level, 'warn')
  assert.equal(judgeWorkerProcesses(1).level, 'ok')
  assert.equal(judgeWorkerProcesses(2).level, 'ok')
  const many = judgeWorkerProcesses(3)
  assert.equal(many.level, 'warn')
  assert.match(many.hint, /8788/)
})

test('judgeLeaseExpired 达到阈值报警', () => {
  assert.equal(judgeLeaseExpired(LEASE_EXPIRED_WARN_COUNT - 1).level, 'ok')
  assert.equal(judgeLeaseExpired(LEASE_EXPIRED_WARN_COUNT).level, 'warn')
  assert.equal(judgeLeaseExpired(undefined).level, 'ok')
})

test('summarize 只有存在 FAIL 时退出码为 1', () => {
  assert.deepEqual(summarize([{ level: 'ok' }, { level: 'warn' }]), { ok: 1, warn: 1, fail: 0, exitCode: 0 })
  assert.deepEqual(summarize([{ level: 'fail' }, { level: 'fail' }]), { ok: 0, warn: 0, fail: 2, exitCode: 1 })
})

test('formatResult 仅在报警或失败且带修法时输出第二行', () => {
  assert.equal(formatResult({ level: 'ok', name: '内存', detail: '充足' }), '[ OK ] 内存 — 充足')
  assert.equal(formatResult({ level: 'warn', name: '内存', detail: '偏低' }), '[WARN] 内存 — 偏低')
  assert.equal(
    formatResult({ level: 'fail', name: '数据库', detail: '连不上', hint: '检查共享服务器' }),
    '[FAIL] 数据库 — 连不上\n       → 检查共享服务器',
  )
})
