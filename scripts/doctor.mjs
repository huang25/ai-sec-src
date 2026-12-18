// ai-sec 环境诊断：一条命令检查依赖服务、配置、本机资源与 worker 状态。
//
// 只读：不写库、不改配置、不启停进程。所有输出经过脱敏，不回显口令与令牌。
// 每项输出 [ OK ] / [WARN] / [FAIL]；FAIL 表示依赖或配置坏到无法工作，退出码为 1。
// 判定逻辑在 scripts/lib/doctor-checks.mjs；各项报警的修法见 docs/runbooks/doctor.md。
//
// 用法：npm run doctor

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  API_REQUIRED_KEYS,
  PROBE_TIMEOUT_MS,
  RUNTIME_REQUIRED_KEYS,
  SANDBOX_IMAGE,
  WEB_DEV_PORT,
  apiEnvFiles,
  formatResult,
  hostPortFromUrl,
  judgeLeaseExpired,
  judgeMemory,
  judgeWorkerProcesses,
  loadEnvLayered,
  redact,
  summarize,
} from './lib/doctor-checks.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const nodeEnv = process.env.NODE_ENV || 'development'

const readText = file => (existsSync(file) ? readFileSync(file, 'utf8') : null)
const firstLine = text => String(text || '').split(/\r?\n/).find(line => line.trim() !== '') || ''

// ---- 配置：加载顺序与应用一致 ------------------------------------------------

const apiDir = join(root, 'nest-admin')
const apiFiles = apiEnvFiles(nodeEnv)
const apiEnv = loadEnvLayered(apiFiles.map(name => readText(join(apiDir, name))))
const runtimeEnv = loadEnvLayered([readText(join(root, 'pi-runtime', '.env'))])
// 输出脱敏用：两套配置里的敏感值都不能出现在终端
const secretsEnv = { ...apiEnv, ...runtimeEnv }

const results = []
function report(result) {
  results.push(result)
  console.log(redact(formatResult(result), secretsEnv))
}

function tcpProbe({ host, port }) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const finish = (ok, error) => {
      socket.destroy()
      resolve({ ok, error })
    }
    socket.setTimeout(PROBE_TIMEOUT_MS, () => finish(false, `超时（${PROBE_TIMEOUT_MS}ms）`))
    socket.on('error', error => finish(false, error.code || error.message))
    socket.on('connect', () => finish(true))
  })
}

async function httpProbe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return { status: response.status, body: await response.text() }
  } catch (error) {
    return { status: 0, error: error.cause?.code || error.name }
  }
}

// ---- 1) 本机资源 ----------------------------------------------------------

{
  const free = os.freemem()
  report({ name: '本机内存', ...judgeMemory(free) })
}

// ---- 2) 配置文件与必需键 ----------------------------------------------------

{
  const found = apiFiles.filter(name => existsSync(join(apiDir, name)))
  const missing = API_REQUIRED_KEYS.filter(key => !apiEnv[key])
  const configFile = found[0] || '.env.development'
  if (found.length === 0)
    report({ name: '控制面配置', level: 'fail', detail: `未找到 ${apiFiles.join(' / ')}`, hint: '在 nest-admin 下新建 .env.development，键名参照同目录的 .env' })
  else if (missing.length > 0)
    report({ name: '控制面配置', level: 'fail', detail: `读取 ${found.join(' > ')}，缺少必需键：${missing.join(', ')}`, hint: `在 nest-admin/${configFile} 补上这些键；不要把口令发到对话里` })
  else report({ name: '控制面配置', level: 'ok', detail: `读取 ${found.join(' > ')}` })
}

{
  const file = join(root, 'pi-runtime', '.env')
  const missing = RUNTIME_REQUIRED_KEYS.filter(key => !runtimeEnv[key])
  if (!existsSync(file))
    report({ name: 'worker 配置', level: 'fail', detail: '未找到 pi-runtime/.env', hint: '按 pi-runtime/.env.example 补齐配置' })
  else if (missing.length > 0)
    report({ name: 'worker 配置', level: 'fail', detail: '缺少必需键：' + missing.join(', '), hint: 'worker 启动时会因缺键直接退出' })
  else report({ name: 'worker 配置', level: 'ok', detail: '读取 pi-runtime/.env' })
}

// ---- 3) 依赖服务连通 --------------------------------------------------------

const dbPort = Number(apiEnv.DB_PORT) || 5432
const dbTarget = apiEnv.DB_HOST ? { host: apiEnv.DB_HOST, port: dbPort } : null
const redisTarget = hostPortFromUrl(runtimeEnv.PI_RUNTIME_REDIS_URL, 6379)
// 控制面（API）是本地开发服务，和 Web、worker 一起在第 6 步检查；这里只探共享依赖。
let apiDocsUrl = `http://127.0.0.1:${apiEnv.APP_PORT || 7001}/api-docs`
try {
  apiDocsUrl = new URL('/api-docs', runtimeEnv.PI_RUNTIME_PLATFORM_URL).toString()
} catch {}

for (const [name, target] of [
  ['数据库', dbTarget],
  ['Redis', redisTarget],
]) {
  if (!target) {
    report({ name: `${name} 连通`, level: 'fail', detail: '配置缺失或不是合法地址，无法探测' })
    continue
  }
  const probe = await tcpProbe(target)
  report(probe.ok
    ? { name: `${name} 连通`, level: 'ok', detail: `${target.host}:${target.port}` }
    : {
        name: `${name} 连通`,
        level: 'fail',
        detail: `${target.host}:${target.port} 不可达：${probe.error}`,
        hint: '确认共享服务器在线、网络可达；恢复后重新运行 npm run doctor',
      })
}

// ---- 4) Docker 与沙箱镜像 ----------------------------------------------------

{
  const bin = runtimeEnv.PI_RUNTIME_DOCKER_BIN || 'docker'
  const info = spawnSync(bin, ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 10000 })
  if (info.error || info.status !== 0) {
    report({
      name: 'Docker',
      level: 'fail',
      detail: `${bin} 不可用：${firstLine(info.stderr) || info.error?.message || `退出码 ${info.status}`}`,
      hint: '启动 Docker Desktop；PI_RUNTIME_DOCKER_BIN 指向的路径必须存在',
    })
  } else {
    report({ name: 'Docker', level: 'ok', detail: `${bin}，服务端版本 ${firstLine(info.stdout)}` })
    const image = spawnSync(bin, ['image', 'inspect', SANDBOX_IMAGE, '--format', '{{.Id}}'], { encoding: 'utf8', timeout: 10000 })
    if (image.status === 0)
      report({ name: '沙箱镜像', level: 'ok', detail: SANDBOX_IMAGE })
    else
      report({ name: '沙箱镜像', level: 'warn', detail: `本地没有 ${SANDBOX_IMAGE}`, hint: '按 pi-runtime/README.md 构建沙箱镜像' })
  }
}

// ---- 5) 数据库只读查询 --------------------------------------------------------

{
  const name = '数据库只读查询'
  // 端口不通时连通性检查已经报过，这里不再重复查询
  if (dbTarget && (await tcpProbe(dbTarget)).ok) {
    let pg
    try {
      pg = createRequire(join(apiDir, 'package.json'))('pg')
    } catch {
      pg = null
    }
    if (!pg)
      report({ name, level: 'warn', detail: '未安装 nest-admin 依赖（pg），跳过', hint: '在仓库根目录运行 npm run install:all' })
    else {
      // 口令只从配置读取，以变量传入，这里不出现字面量
      const { DB_USERNAME: user, DB_PASSWORD: pass, DB_DATABASE: database } = apiEnv
      const client = new pg.Client({
        host: dbTarget.host,
        port: dbTarget.port,
        user,
        password: pass,
        database,
        connectionTimeoutMillis: PROBE_TIMEOUT_MS,
      })
      try {
        await client.connect()
        await client.query('SELECT 1')
        const { rows } = await client.query(
          `SELECT count(*)::int AS n FROM platform.pi_runs
           WHERE interruption_code = 'LEASE_EXPIRED' AND interrupted_at >= now() - interval '24 hours'`,
        )
        report({ name, level: 'ok', detail: '连接成功（SELECT 1）' })
        report({ name: '租约过期', ...judgeLeaseExpired(rows[0]?.n) })
      } catch (error) {
        report({
          name,
          level: 'fail',
          detail: `端口可达但连接或查询失败：${firstLine(error.message)}`,
          hint: '账号、密码或库名不对，或数据库连接数已满；提示超时或连接被重置说明握手被拒',
        })
      } finally {
        await client.end().catch(() => {})
      }
    }
  }
}

// ---- 6) 本地服务与 worker 进程 -------------------------------------------------

for (const [name, url] of [
  ['API 服务', apiDocsUrl],
  ['Web 开发服务', `http://127.0.0.1:${WEB_DEV_PORT}/`],
]) {
  const probe = await httpProbe(url)
  if (probe.status >= 200 && probe.status < 500)
    report({ name, level: 'ok', detail: `${url} 响应 ${probe.status}` })
  else
    report({ name, level: 'warn', detail: `${url} 无响应（${probe.status || probe.error}）`, hint: '需要时在仓库根目录运行 npm run dev' })
}

{
  const port = Number(runtimeEnv.PI_RUNTIME_HEALTH_PORT) || 8788
  const url = `http://127.0.0.1:${port}/health`
  const probe = await httpProbe(url)
  if (probe.status === 200) {
    let state = {}
    try {
      state = JSON.parse(probe.body)
    } catch {}
    report({ name: 'worker 健康检查', level: 'ok', detail: `${url} 并发 ${state.concurrency}，活跃任务 ${state.active}` })
  } else if (probe.status === 503) {
    report({ name: 'worker 健康检查', level: 'warn', detail: `${url} 返回 503`, hint: '进程在但 Redis 连接不通或失联后未恢复：先看 worker 日志；Redis 已恢复时重启 npm run dev:worker' })
  } else {
    report({ name: 'worker 健康检查', level: 'warn', detail: `${url} 无响应（${probe.status || probe.error}）`, hint: '需要时运行 npm run dev:worker' })
  }
}

{
  const isWindows = process.platform === 'win32'
  const list = isWindows
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process -Filter "name=\'node.exe\'" | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', timeout: 15000 })
    : spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 10000 })
  if (list.error || list.status !== 0)
    report({ name: 'worker 进程', level: 'warn', detail: '无法枚举进程', hint: `手工检查：${isWindows ? '任务管理器' : 'ps aux | grep worker'}` })
  else {
    const count = (list.stdout || '').split(/\r?\n/).filter(line => line.includes('src/worker.ts')).length
    report({ name: 'worker 进程', ...judgeWorkerProcesses(count) })
  }
}

// ---- 汇总 -------------------------------------------------------------------

const summary = summarize(results)
console.log(`\ndoctor 完成：${summary.ok} 项正常，${summary.warn} 项提醒，${summary.fail} 项失败`)
process.exit(summary.exitCode)
