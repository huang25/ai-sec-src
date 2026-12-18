// verify 的纯判定逻辑，独立成模块以便自测（verify-policy.test.mjs）。

export function parseVersion(text) {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(text).trim())
  if (!match)
    throw new Error(`无法解析版本号: ${text}`)
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
}

export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index])
      return a[index] < b[index] ? -1 : 1
  }
  return 0
}

const comparators = {
  '>=': result => result >= 0,
  '>': result => result > 0,
  '<=': result => result <= 0,
  '<': result => result < 0,
  '=': result => result === 0,
}

/** 只支持 `>= > <= < =` 与空格分隔的与条件；其它写法直接报错，避免静默放行。 */
export function satisfies(version, range) {
  const clauses = String(range).trim().split(/\s+/).filter(Boolean)
  if (clauses.length === 0)
    return true
  for (const clause of clauses) {
    if (clause === '*')
      continue
    const match = /^(>=|<=|>|<|=)?(.*)$/.exec(clause)
    const operator = match[1] || '='
    const target = match[2]
    const comparator = comparators[operator]
    if (!comparator || !/^v?\d/.test(target))
      throw new Error(`不支持的版本范围: ${range}（只支持 >= > <= < = 与 *）`)
    if (!comparator(compareVersions(version, target)))
      return false
  }
  return true
}

/** strict 模式下 SKIP 视为失败；PASS 永远不是失败。 */
export function isFailure(status, strict) {
  return status === 'fail' || (strict && status === 'skip')
}

/**
 * 从变更文件里挑出需要跑「相关单测」的源码文件。
 * 只认 prefix 下、指定扩展名的源码；排除测试文件自身、node_modules/dist。
 * 用 jest --findRelatedTests 的反面：这里选的是「被测源码」，jest 会据此反查依赖它的用例。
 */
export function relatedTestFiles(changed, prefix, exts = ['.ts', '.js', '.tsx', '.jsx']) {
  return changed.filter((file) => {
    if (!file.startsWith(prefix)) return false
    if (/(^|\/)(node_modules|dist)\//.test(file)) return false
    if (/\.(spec|test)\.[cm]?[jt]sx?$/.test(file)) return false
    return exts.some(ext => file.endsWith(ext))
  })
}

/** 从 package.json 的 test 脚本里取出单测文件，保证门禁与 npm test 跑同一批文件。没有则返回空数组。 */
export function unitTestFiles(scripts) {
  const command = String((scripts || {}).test || '')
  const runnerIndex = command.split(/\s+/).indexOf('--test')
  if (runnerIndex < 0)
    return []
  return command
    .split(/\s+/)
    .slice(runnerIndex + 1)
    .filter(token => /\.test\.[cm]?[jt]s$/.test(token))
}

const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

function dependencyEntries(pkg) {
  const entries = []
  for (const section of DEPENDENCY_SECTIONS)
    for (const [name, version] of Object.entries(pkg?.[section] || {}))
      entries.push(`${section}:${name}@${version}`)
  return entries.sort()
}

/**
 * package.json 的依赖段有没有变化。只加脚本、改名字不算大改动；
 * 任一侧不是合法 JSON 时按「变了」处理，宁可多要一份简报。
 */
export function dependencySectionsChanged(before, after) {
  let oldPkg
  let newPkg
  try {
    oldPkg = before?.trim() ? JSON.parse(before) : {}
    newPkg = JSON.parse(after)
  }
  catch {
    return true
  }
  const oldEntries = dependencyEntries(oldPkg)
  const newEntries = dependencyEntries(newPkg)
  return oldEntries.length !== newEntries.length || oldEntries.some((entry, index) => entry !== newEntries[index])
}

/** 变更集按子项目归类，供 --changed 模式决定各步骤跑/跳过。 */
export function scopeOfChanged(changed) {
  return {
    api: changed.some(file => file.startsWith('nest-admin/')),
    runtime: changed.some(file => file.startsWith('pi-runtime/')),
    web: changed.some(file => file.startsWith('web-2/')),
  }
}

// ---- 失败归因 ----------------------------------------------------------------

/** 明确的测试失败：jest 汇总行、node --test 的失败用例、tsc / eslint 的报错。 */
const TEST_FAILURE_RE = /(^|\n)\s*(Tests?:|Test Suites?:)[^\n]*\bfailed\b|(^|\n)\s*(✖|not ok)\s|(^|\n)[^\n]*error TS\d+|(^|\n)\s*\d+:\d+\s+error\s/

/** 各类环境问题的输出特征与修法。顺序即报告顺序。
 *  authoritative：出现即说明失败由它引起（应用在做事之前就拒绝了），即使同时有测试失败汇总也归环境。 */
const ENV_CAUSES = [
  {
    test: /heap out of memory|Reached heap limit|Allocation failed/i,
    reason: '内存不足',
    hint: '关闭占内存的程序后重跑；npm run doctor 可看空闲内存',
  },
  {
    test: /ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/,
    reason: '依赖服务不可达',
    hint: '跑 npm run doctor 检查数据库、Redis 与本地服务',
  },
  {
    test: /ENOSPC|no space left on device/i,
    reason: '磁盘空间不足',
    hint: '清理临时目录所在磁盘的空间后重跑',
    authoritative: true,
  },
  {
    test: /RECOVERY_STORAGE_FULL|恢复存储可用空间不足/,
    reason: '恢复存储所在磁盘空间不足',
    hint: 'pi-runtime 状态目录所在磁盘的剩余空间低于 PI_RUNTIME_RECOVERY_MIN_FREE_MB（默认 512 MB）；清理该磁盘空间后重跑',
    authoritative: true,
  },
]

/**
 * 判定一个没通过的步骤是什么原因：
 *   regression  代码或文档问题：有明确的测试、类型、lint 报错
 *   env          运行环境问题：进程被杀、内存不足、依赖服务不可达、依赖未安装
 *   unknown      两者信号都没有，原样输出，不硬猜
 * 输出里同时有测试失败和环境特征时算回归（确实有东西坏了），并注明环境特征；
 * 例外是 authoritative 的环境原因（如磁盘写满）：应用在做事之前就拒绝了，测试失败只是它的结果，归环境。
 */
export function classifyFailure(step, { strict = false } = {}) {
  if (step.status === 'pass')
    return { kind: 'pass' }
  if (step.status === 'skip') {
    return strict
      ? { kind: 'env', reason: step.detail, hint: '先安装依赖：npm run install:all；cd pi-runtime && npm ci' }
      : { kind: 'skip' }
  }
  // 步骤自己已说明原因的（如凭据扫描命中），不再从输出推断
  if (step.known)
    return { kind: step.known }
  const output = `${step.stdout || ''}\n${step.stderr || ''}`
  const causes = ENV_CAUSES.filter(cause => cause.test.test(output))
  if (step.signal || step.code === null)
    causes.push({ reason: `进程被终止（${step.signal || '无退出码'}）`, hint: '通常是系统内存不足回收了进程；跑 npm run doctor 看本机资源' })
  else if (step.code > 128)
    causes.push({ reason: `进程异常退出（退出码 ${step.code}）`, hint: '通常是内存不足或被系统终止；跑 npm run doctor 看本机资源' })

  if (!causes.length)
    return TEST_FAILURE_RE.test(output) ? { kind: 'regression' } : { kind: 'unknown' }
  const reason = [...new Set(causes.map(cause => cause.reason))].join('、')
  const hint = causes[causes.length - 1].hint
  if (causes.some(cause => cause.authoritative))
    return { kind: 'env', reason, hint }
  return TEST_FAILURE_RE.test(output)
    ? { kind: 'regression', note: `输出里另有环境特征：${reason}` }
    : { kind: 'env', reason, hint }
}

// ---- 文档可达性 ------------------------------------------------------------

/**
 * 从入口沿 edges（Map<节点, 节点数组>）做深度优先遍历，返回可达节点集合。
 * 用于判定孤儿文档：入口是 docs/README.md，边是文档之间的相对链接。
 */
export function reachableFrom(entry, edges) {
  const seen = new Set()
  const stack = [entry]
  while (stack.length > 0) {
    const node = stack.pop()
    if (seen.has(node))
      continue
    seen.add(node)
    stack.push(...(edges.get(node) || []))
  }
  return seen
}
