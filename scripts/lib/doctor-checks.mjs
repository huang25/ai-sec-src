// npm run doctor 的纯判定逻辑，独立成模块以便自测（doctor-checks.test.mjs）。
// 这里不读文件、不发请求、不起进程；输入输出都是普通值。

/** 空闲物理内存低于此值报警（字节）。低于 2GB 时 Docker 沙箱容易把 worker 挤掉。 */
export const MEMORY_WARN_BYTES = 2 * 1024 ** 3

/** 探测依赖服务与本地服务的超时（毫秒）。 */
export const PROBE_TIMEOUT_MS = 3000

/** 近 24 小时因租约过期而中断的运行数达到此值时报警。 */
export const LEASE_EXPIRED_WARN_COUNT = 3

/** 各工作流配置里默认使用的沙箱镜像（见 pi-runtime/platform-workflows/*.json）。 */
export const SANDBOX_IMAGE = 'pi-runtime-sandbox:latest'

/** web-2 开发服务端口，定义在 web-2/vite.config.ts 的 server.port。 */
export const WEB_DEV_PORT = 8089

/** nest-admin 启动必需的数据库键。 */
export const API_REQUIRED_KEYS = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']

/** pi-runtime worker 启动必需的键（见 pi-runtime/src/worker.ts 启动处的校验）。 */
export const RUNTIME_REQUIRED_KEYS = [
  'PI_RUNTIME_REDIS_URL',
  'PI_RUNTIME_SERVICE_TOKEN',
  'PI_RUNTIME_PLATFORM_URL',
  'PI_RUNTIME_TASK_SECRET',
]

/** 输出时需要替换为 *** 的键：值是口令或令牌，或者连接串里带口令。 */
export const SENSITIVE_KEYS = [
  'DB_PASSWORD',
  'PI_RUNTIME_REDIS_URL',
  'PI_RUNTIME_SERVICE_TOKEN',
  'PI_RUNTIME_TASK_SECRET',
]

const ENV_LINE_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*?)\s*$/

/**
 * 解析 .env 文本为普通对象。与 dotenv 的常见写法一致：
 * 支持 `export KEY=`、成对引号、行首 `#` 注释；未加引号的值去掉行尾 ` # 注释`。
 */
export function parseEnvFile(text) {
  const out = {}
  for (const rawLine of String(text).split(/\r?\n/)) {
    const match = ENV_LINE_RE.exec(rawLine)
    if (!match)
      continue
    const [, key, rawValue] = match
    const first = rawValue[0]
    if ((first === '"' || first === '\'') && rawValue.length >= 2 && rawValue.endsWith(first))
      out[key] = rawValue.slice(1, -1)
    else out[key] = rawValue.replace(/\s+#.*$/, '').trim()
  }
  return out
}

/**
 * 按应用的加载顺序合并环境文件：第一个出现的键优先（.env.local > .env.development > .env）。
 * files 按优先级从高到低给出；process.env 里已有的值优先于文件（dotenv 不覆盖已有变量）。
 */
export function loadEnvLayered(texts, processEnv = process.env) {
  const merged = {}
  for (const text of texts) {
    for (const [key, value] of Object.entries(text ? parseEnvFile(text) : {})) {
      if (!(key in merged))
        merged[key] = value
    }
  }
  return { ...merged, ...processEnv }
}

/** 应用读取 nest-admin 配置的顺序；nodeEnv 缺省为 development，与本地开发一致。 */
export function apiEnvFiles(nodeEnv = 'development') {
  return ['.env.local', `.env.${nodeEnv}`, '.env']
}

/** 去掉连接串里的凭据与查询串，只保留协议、主机、端口和路径，便于安全输出。 */
export function maskUrl(url) {
  const parsed = new URL(String(url))
  parsed.username = ''
  parsed.password = ''
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

/** 从连接串取主机与端口；没写端口时用 defaultPort。解析失败返回 null。 */
export function hostPortFromUrl(url, defaultPort) {
  try {
    const parsed = new URL(String(url))
    if (!parsed.hostname)
      return null
    return { host: parsed.hostname, port: Number(parsed.port) || defaultPort }
  } catch {
    return null
  }
}

/** 取某个敏感值里真正需要遮住的部分：连接串遮口令，其它值整体遮住。返回空串表示不用处理。 */
function secretOf(value) {
  const text = String(value || '')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text))
    return text
  try {
    return new URL(text).password ? decodeURIComponent(new URL(text).password) : ''
  } catch {
    return text
  }
}

/** 把文本里出现的敏感值替换为 ***；过短的值不处理，避免把所有内容都替换掉。 */
export function redact(text, env) {
  let output = String(text)
  const secrets = SENSITIVE_KEYS
    .map(key => secretOf(env[key]))
    .filter(value => value.length >= 4)
    .sort((left, right) => right.length - left.length)
  for (const secret of secrets) output = output.split(secret).join('***')
  return output
}

/** 内存判读：低于阈值只报警，不判失败。 */
export function judgeMemory(freeBytes, warnBytes = MEMORY_WARN_BYTES) {
  const gb = (Number(freeBytes) / 1024 ** 3).toFixed(2)
  const warnGb = (warnBytes / 1024 ** 3).toFixed(2)
  return freeBytes < warnBytes
    ? { level: 'warn', detail: `空闲物理内存 ${gb} GB，低于 ${warnGb} GB`, hint: '关闭占内存的程序；任务运行时 Docker 沙箱会进一步占用内存' }
    : { level: 'ok', detail: `空闲物理内存 ${gb} GB` }
}

/**
 * worker 进程数判读。`node --watch` 模式下一个 worker 是父子两个进程，
 * 无 watch 直接运行是一个，所以 1 到 2 个都算正常。
 */
export function judgeWorkerProcesses(count) {
  if (count === 0)
    return { level: 'warn', detail: '未发现 worker 进程', hint: '在仓库根目录运行 npm run dev:worker' }
  if (count > 2)
    return { level: 'warn', detail: `发现 ${count} 个 worker 进程`, hint: '只保留一个实例：多个实例会争抢健康检查端口 8788，并中断心跳' }
  return { level: 'ok', detail: `worker 进程 ${count} 个（watch 模式为父子 2 个）` }
}

/** 近 24 小时租约过期次数判读。 */
export function judgeLeaseExpired(count, warnCount = LEASE_EXPIRED_WARN_COUNT) {
  const total = Number(count) || 0
  if (total >= warnCount)
    return { level: 'warn', detail: `近 24 小时有 ${total} 次运行因租约过期中断`, hint: '通常是 worker 在任务运行中被重启或系统回收，检查内存与 worker 进程' }
  return { level: 'ok', detail: `近 24 小时 ${total} 次运行因租约过期中断` }
}

/** 汇总各项结果，决定退出码：有 FAIL 即失败。 */
export function summarize(results) {
  const count = level => results.filter(result => result.level === level).length
  const failed = count('fail')
  return {
    ok: count('ok'),
    warn: count('warn'),
    fail: failed,
    exitCode: failed > 0 ? 1 : 0,
  }
}

/** 单项结果的输出行；有修法提示时另起一行。 */
export function formatResult(result) {
  const label = { ok: ' OK ', warn: 'WARN', fail: 'FAIL' }[result.level]
  const line = `[${label}] ${result.name} — ${result.detail}`
  return result.level === 'ok' || !result.hint ? line : `${line}\n       → ${result.hint}`
}
