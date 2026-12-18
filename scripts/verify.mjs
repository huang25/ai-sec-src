// ai-sec 统一验证入口。
//
// 默认跑这些检查：
//   0) 运行时前置校验：Node 版本满足根 package.json 的 engines.node，否则立即失败
//   1) 结构/文档：必需文档存在、相对链接可解析、AGENTS.md 章节完整、技能 frontmatter 合规、
//      docs/ 下每个文档都能从 docs/README.md 沿链接点到（孤儿文档判定）
//   1b) 执行卡：AGENTS.md 必须有「执行卡 / 冲突裁决」与 MUST·ASK·NEVER 标记
//   2) 任务简报门禁：docs/tasks/ 简报格式与必需章节；大改动必须带任务简报
//
// 文档类检查（docs:structure / agents:card / tasks:gate）在 --staged（提交）时只提示不拦截：
// 文档问题不该挡住代码提交，`npm run verify` 与推送前仍按失败处理。凭据扫描不降级。
//   2b) 凭据扫描：变更文件里的疑似凭据（只报位置，不回显内容）
//   3) 子项目类型检查：nest-admin(tsc --noEmit)、pi-runtime(tsc --noEmit)
//   4) 子项目单元测试：nest-admin(jest)、pi-runtime(node --test)
//   5) 变更文件 lint：nest-admin 与 pi-runtime 的变更源码、web-2 的新增源码跑 eslint --quiet
//   6) harness 自测：verify 自身判定逻辑（版本范围 / strict 语义 / 失败归因）与凭据扫描规则
//
// 没通过的项会归因：代码/文档回归、环境问题（内存不足、依赖服务不可达、依赖未安装）、未归类。
// 两类失败退出码都是 1，归因只影响汇总怎么报。判定在 scripts/lib/verify-policy.mjs 的 classifyFailure()。
//
// 用法：
//   node scripts/verify.mjs              # 全量（比较工作区与 HEAD）
//   node scripts/verify.mjs --strict     # SKIP 视为失败（CI / pre-commit 用）
//   node scripts/verify.mjs --docs-only  # 只做结构/文档检查（快）
//   node scripts/verify.mjs --staged     # 只检查已暂存变更（pre-commit 用）；后端单测只跑暂存源码相关用例
//   node scripts/verify.mjs --staged --all-tests  # 强制全量后端单测（需要时才用）
//   node scripts/verify.mjs --changed    # 快速模式：后端单测只跑改动相关用例（本地开发反馈用）
//   node scripts/verify.mjs --web        # 纯前端模式：只查文档/凭据/新增前端 lint，完全跳过后端与运行时
//
// 比较基线：默认 HEAD；CI 用 VERIFY_DIFF_BASE 指定目标分支。
// 注：web-2 的 vue-tsc 存在存量类型错误，暂不纳入默认门禁（见 docs/runbooks/verify.md）。

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statfsSync } from 'node:fs'
import os from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkMarkdown, extractLinks, resolveLink, headings, frontmatter } from './lib/markdown.mjs'
import { classifyFailure, dependencySectionsChanged, reachableFrom, relatedTestFiles, satisfies, scopeOfChanged, unitTestFiles } from './lib/verify-policy.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const docsOnly = process.argv.slice(2).includes('--docs-only')
const staged = process.argv.slice(2).includes('--staged')
const strict = process.argv.slice(2).includes('--strict')
const changedMode = process.argv.slice(2).includes('--changed')
const webMode = process.argv.slice(2).includes('--web')
const allTests = process.argv.slice(2).includes('--all-tests')
const diffBase = process.env.VERIFY_DIFF_BASE || 'HEAD'

// ---- 0) 运行时前置校验 --------------------------------------------------
// 在跑几十秒检查之前确认 Node 版本正确、临时目录写得进去，避免产出“通过”的假报告或晦涩的崩溃。

/** 临时目录所在磁盘的可用空间低于此值时不再往下跑：jest / ts-jest 写不了缓存，只会报晦涩的 ENOSPC。 */
const MIN_FREE_BYTES = 1024 ** 3

function freeBytesOfTemp() {
  try {
    const stat = statfsSync(os.tmpdir())
    return stat.bavail * stat.bsize
  } catch {
    return null
  }
}

function preflight() {
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch (error) {
    return { name: 'runtime:preflight', status: 'fail', detail: `读取根 package.json 失败: ${error.message}` }
  }

  const range = pkg.engines && pkg.engines.node
  if (!range)
    return { name: 'runtime:preflight', status: 'fail', detail: '根 package.json 缺少 engines.node' }

  const version = process.versions.node
  try {
    const ok = satisfies(version, range)
    const detail = `node v${version} ${ok ? '满足' : '不满足'} ${range}（${process.execPath}），git ${git(['rev-parse', '--short', 'HEAD']) || '未初始化'}`
    if (!ok)
      return { name: 'runtime:preflight', status: 'fail', reason: 'Node 版本不满足', detail: `${detail}；请切换到满足 ${range} 的 Node 后重跑` }

    // 只查文档、只跑 lint 的档位不写任何东西，不受磁盘空间影响
    const free = docsOnly || webMode ? null : freeBytesOfTemp()
    if (free !== null && free < MIN_FREE_BYTES) {
      return {
        name: 'runtime:preflight',
        status: 'fail',
        reason: '磁盘空间不足',
        detail: `临时目录 ${os.tmpdir()} 所在磁盘只剩 ${(free / 1024 ** 3).toFixed(2)} GB，单测写不了缓存；清理该磁盘空间后重跑`,
      }
    }
    return { name: 'runtime:preflight', status: 'pass', detail }
  } catch (error) {
    return { name: 'runtime:preflight', status: 'fail', detail: error.message }
  }
}

// ---- 1) 结构 / 文档检查 -------------------------------------------------

const REQUIRED_DOCS = [
  'README.md',
  'AGENTS.md',
  'docs/README.md',
  'docs/architecture.md',
  'docs/conventions.md',
  'docs/definition-of-done.md',
  'docs/decisions/README.md',
  'docs/runbooks/verify.md',
  'docs/tasks/README.md',
  'docs/templates/adr.md',
  'docs/templates/skill.md',
  'docs/templates/task.md',
  'skills/README.md',
]

// 纳入链接校验的「受管」文档：只查 harness 层，不牵连历史需求文档存量。
const MANAGED_FILES = [
  'README.md',
  'AGENTS.md',
  'docs/README.md',
  'docs/architecture.md',
  'docs/conventions.md',
  'docs/definition-of-done.md',
  'docs/archive/README.md',
  'docs/2026-11-17-业务基础数据模块/README.md',
]
const MANAGED_DIRS = ['docs/decisions', 'docs/runbooks', 'docs/tasks', 'docs/templates', 'skills']

// 不参与孤儿判定的位置：入口自身、第三方技能包自带的文档、任务简报（按日期命名，目录即索引）。
// 其它 README（索引页）同样必须可达。
const DOCS_ENTRY = 'docs/README.md'
const ORPHAN_EXEMPT_PREFIXES = ['docs/skills/skills/', 'docs/tasks/']

// AGENTS.md 每次对话都会加载，只保留执行所需的章节；其余内容放 docs/，按需再读。
// 章节清单以本数组为准。
const AGENT_SECTIONS = [
  ['执行卡', 'execution card'],
  ['冲突裁决', 'precedence', '优先级'],
  ['quick start', '快速开始', '命令'],
  ['目录', 'where things live'],
]

function managedMarkdown() {
  const files = MANAGED_FILES.map((rel) => join(root, rel)).filter((abs) => existsSync(abs))
  for (const dir of MANAGED_DIRS) {
    const abs = join(root, dir)
    if (existsSync(abs)) files.push(...walkMarkdown(abs))
  }
  return [...new Set(files)].sort()
}

function checkStructure() {
  const errors = []

  for (const rel of REQUIRED_DOCS) {
    if (!existsSync(join(root, rel))) errors.push(`缺少必需文档: ${rel}`)
  }

  const files = managedMarkdown()
  let linkCount = 0
  for (const file of files) {
    for (const target of extractLinks(readFileSync(file, 'utf8'))) {
      linkCount++
      if (!existsSync(resolveLink(file, target))) {
        errors.push(`${relative(root, file)} -> 链接失效: ${target}`)
      }
    }
  }

  const agentsPath = join(root, 'AGENTS.md')
  if (existsSync(agentsPath)) {
    const hs = headings(readFileSync(agentsPath, 'utf8')).map((h) => h.toLowerCase())
    for (const alts of AGENT_SECTIONS) {
      if (!hs.some((h) => alts.some((alt) => h.includes(alt.toLowerCase())))) {
        errors.push(`AGENTS.md 缺少章节: ${alts[0]}`)
      }
    }
  }

  const skillsDir = join(root, 'skills')
  if (existsSync(skillsDir)) {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const skillPath = join(skillsDir, entry.name, 'SKILL.md')
      if (!existsSync(skillPath)) {
        errors.push(`技能 ${entry.name} 缺少 SKILL.md`)
        continue
      }
      const fm = frontmatter(readFileSync(skillPath, 'utf8'))
      if (!/^name\s*:/m.test(fm)) errors.push(`技能 ${entry.name}/SKILL.md 缺少 frontmatter: name`)
      if (!/^description\s*:/m.test(fm)) errors.push(`技能 ${entry.name}/SKILL.md 缺少 frontmatter: description`)
    }
  }

  return { errors, files: files.length, linkCount }
}

/** 孤儿文档：docs/ 下的 md 无法从 DOCS_ENTRY 沿相对链接点到。
 *  边只认指向 docs/ 内真实存在的 md 的链接；边可以来自任何文档（含不受管的历史文档）。 */
function checkOrphans() {
  const docsDir = join(root, 'docs')
  const files = walkMarkdown(docsDir)
  const toPosix = abs => relative(root, abs).split(sep).join('/')
  // Windows 文件系统不区分大小写：链接写法与真实路径大小写不同时不该被误判为不可达
  const key = abs => (process.platform === 'win32' ? abs.toLowerCase() : abs)
  const isDocInside = (abs) => {
    const rel = relative(docsDir, abs)
    return rel !== '' && !rel.startsWith('..') && !/^[a-zA-Z]:/.test(rel) && /\.md$/i.test(abs)
  }

  const edges = new Map()
  for (const file of files) {
    const targets = []
    for (const target of extractLinks(readFileSync(file, 'utf8'))) {
      const abs = resolveLink(file, target)
      if (isDocInside(abs) && existsSync(abs))
        targets.push(key(abs))
    }
    edges.set(key(file), targets)
  }

  const reachable = reachableFrom(key(join(root, DOCS_ENTRY)), edges)
  const errors = files
    .filter(abs => !reachable.has(key(abs)))
    .map(abs => toPosix(abs))
    .filter(rel =>
      rel !== DOCS_ENTRY
      && !ORPHAN_EXEMPT_PREFIXES.some(prefix => rel.startsWith(prefix)))
    .map(rel => `孤儿文档（无法从 ${DOCS_ENTRY} 点到）: ${rel}`)

  return { errors, total: files.length }
}

// ---- 1b) 执行卡：AGENTS.md 必须保留最短执行约束 -------------------------

const CARD_MARKERS = ['MUST', 'ASK', 'NEVER']

function checkExecutionCard() {
  const file = join(root, 'AGENTS.md')
  if (!existsSync(file)) return { errors: ['缺少 AGENTS.md（执行卡）'] }
  const text = readFileSync(file, 'utf8')
  const hs = headings(text).map((h) => h.toLowerCase())
  const errors = []
  if (!hs.some((h) => h.includes('执行卡'))) errors.push('AGENTS.md 缺少「执行卡」章节')
  if (!hs.some((h) => h.includes('冲突裁决'))) errors.push('AGENTS.md 缺少「冲突裁决」小节')
  for (const marker of CARD_MARKERS) {
    if (!new RegExp(`\\b${marker}\\b`).test(text))
      errors.push(`AGENTS.md 执行卡缺少 ${marker} 标记`)
  }
  return { errors }
}

// ---- 2) 任务门禁：简报格式 + 大改动必须带简报 ----------------------------

const TASK_DIR = 'docs/tasks'
/** docs/tasks/ 下不是简报的文件：只有规则说明。改它不算「附带了简报」。 */
const TASK_NON_BRIEFS = new Set(['README.md'])
const TASK_NAME_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/
const TASK_SECTIONS = ['背景', '范围', '方案', '验证', '风险与回滚']
// 简报只留给真正的大改动；规则说明见 docs/tasks/README.md，数值以这里为准。
const BIG_CHANGE_FILES = 15
const BIG_CHANGE_LINES = 500
/** 动了这些文件即使只改一行也算大改动：任意位置的锁文件、部署 SQL、容器编排。
 *  子项目 package.json 只在依赖段变化时才算（见 dependencySectionsChanged），加脚本不算；根 package.json 不算。 */
const BIG_CHANGE_PATHS = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$|^deploy\/.*\.sql$|^docker\//
const CODE_PREFIXES = ['nest-admin/src/', 'nest-admin/deploy/', 'web-2/src/', 'pi-runtime/', 'docker/', 'scripts/']

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return result.status === 0 ? (result.stdout || '').trim() : ''
}

const linesOf = text => text.split('\n').map(line => line.trim()).filter(Boolean)

function changedFiles() {
  if (staged)
    return linesOf(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR']))
  const tracked = linesOf(git(['diff', '--name-only', '--diff-filter=ACMR', diffBase]))
  const untracked = linesOf(git(['ls-files', '--others', '--exclude-standard']))
  return [...new Set([...tracked, ...untracked])]
}

function addedFiles() {
  if (staged)
    return linesOf(git(['diff', '--cached', '--name-only', '--diff-filter=A']))
  const added = linesOf(git(['diff', '--name-only', '--diff-filter=A', diffBase]))
  const untracked = linesOf(git(['ls-files', '--others', '--exclude-standard']))
  return [...new Set([...added, ...untracked])]
}

function isCodeFile(file) {
  if (!CODE_PREFIXES.some(prefix => file.startsWith(prefix))) return false
  if (/\.(md|json|ya?ml|lock|png|jpe?g|gif|svg|ico|pdf)$/i.test(file)) return false
  if (/\.(spec|test)\.[cm]?[jt]sx?$/.test(file)) return false
  if (/(^|\/)(node_modules|dist)\//.test(file)) return false
  return true
}

function changedCodeStats() {
  const stats = { files: 0, lines: 0 }
  const numstat = staged
    ? git(['diff', '--cached', '--numstat'])
    : git(['diff', '--numstat', diffBase])
  for (const line of linesOf(numstat)) {
    const [add, del, path] = line.split('\t')
    if (!path || !isCodeFile(path)) continue
    stats.files += 1
    stats.lines += (Number(add) || 0) + (Number(del) || 0)
  }
  if (!staged) {
    for (const file of linesOf(git(['ls-files', '--others', '--exclude-standard']))) {
      if (!isCodeFile(file) || !existsSync(join(root, file))) continue
      stats.files += 1
      stats.lines += readFileSync(join(root, file), 'utf8').split('\n').length
    }
  }
  return stats
}

function checkTasks() {
  const errors = []
  const dir = join(root, TASK_DIR)
  if (!existsSync(dir))
    return { errors: [`缺少任务简报目录: ${TASK_DIR}`], count: 0, stats: { files: 0, lines: 0 }, big: false }

  const briefs = readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.md') && !TASK_NON_BRIEFS.has(entry.name))
    .map(entry => entry.name)
  for (const name of briefs) {
    const rel = `${TASK_DIR}/${name}`
    if (!TASK_NAME_RE.test(name))
      errors.push(`${rel} 文件名不符合 YYYY-MM-DD-kebab-case.md`)
    const hs = headings(readFileSync(join(dir, name), 'utf8')).map(heading => heading.trim())
    for (const section of TASK_SECTIONS) {
      if (!hs.some(heading => heading.startsWith(section)))
        errors.push(`${rel} 缺少章节: ${section}`)
    }
  }

  const changed = changedFiles()
  const stats = changedCodeStats()
  // 只改规则说明不算「附带了简报」
  const briefTouched = changed.some(file =>
    file.startsWith(`${TASK_DIR}/`) && file.endsWith('.md') && !TASK_NON_BRIEFS.has(file.slice(TASK_DIR.length + 1)))
  const bySize = stats.files >= BIG_CHANGE_FILES || stats.lines >= BIG_CHANGE_LINES
  const sensitive = changed.filter(file =>
    BIG_CHANGE_PATHS.test(file)
    || (file.endsWith('package.json') && file !== 'package.json'
      && dependencySectionsChanged(git(['show', `${diffBase}:${file}`]), readFileSync(join(root, file), 'utf8'))))
  const big = bySize || sensitive.length > 0
  if (big && !briefTouched) {
    errors.push(
      bySize
        ? `本次变更涉及 ${stats.files} 个代码文件 / ${stats.lines} 行，属于大改动，但没有修改 ${TASK_DIR}/ 下的任务简报`
        : `本次变更动了依赖清单 / 部署 SQL / 容器编排（${sensitive.join('、')}），属于大改动，但没有修改 ${TASK_DIR}/ 下的任务简报`,
    )
  }

  return { errors, count: briefs.length, stats, big }
}

// ---- 3) 子项目检查 ------------------------------------------------------

function runStep(name, entry, args, cwd) {
  if (!existsSync(entry)) {
    return { name, status: 'skip', detail: `未找到 ${relative(root, entry)}（先安装依赖）` }
  }
  const result = spawnSync(process.execPath, [entry, ...args], { cwd, encoding: 'utf8' })
  const ok = result.status === 0
  return {
    name,
    status: ok ? 'pass' : 'fail',
    detail: typeof result.status === 'number' ? undefined : '进程未正常退出',
    signal: result.signal,
    code: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

/** --changed 模式下，子项目无改动时跳过其类型检查/测试，避免付无关的固定成本。
 *  --web 模式下后端/运行时步骤一律跳过。
 *  传函数而非结果对象，确保被跳过的步骤根本不执行（spawn 子进程有真实耗时）。 */
function skipIfUntouched(name, hasChange, makeStep) {
  if (webMode)
    return { name, status: 'skip', detail: '纯前端模式（--web）' }
  if (changedMode && !hasChange)
    return { name, status: 'skip', detail: `无相关改动（--changed）` }
  return makeStep()
}

// runtime:test 直接以 node 运行测试文件（不是单个脚本入口），单独实现。
// 测试清单取自 pi-runtime/package.json 的 test 脚本，与 npm test 是同一批文件。
function runtimeTests() {
  const runtime = join(root, 'pi-runtime')
  const manifest = join(runtime, 'package.json')
  if (!existsSync(manifest))
    return { name: 'runtime:test', status: 'skip', detail: '未找到 pi-runtime/package.json' }
  const testFiles = unitTestFiles(JSON.parse(readFileSync(manifest, 'utf8')).scripts)
  if (testFiles.length === 0) {
    return {
      name: 'runtime:test',
      status: 'fail',
      known: 'regression',
      stdout: 'pi-runtime/package.json 的 test 脚本里没有 node --test 的单测文件，门禁无法确认跑了哪些用例',
    }
  }
  const missing = testFiles.filter(file => !existsSync(join(runtime, file)))
  if (missing.length > 0) {
    return {
      name: 'runtime:test',
      status: 'fail',
      known: 'regression',
      stdout: `pi-runtime/package.json 的 test 脚本列了不存在的文件：${missing.join('、')}`,
    }
  }
  const result = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: runtime, encoding: 'utf8' })
  return {
    name: 'runtime:test',
    status: result.status === 0 ? 'pass' : 'fail',
    detail: `${testFiles.length} 个测试文件`,
    signal: result.signal,
    code: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

// pi-runtime lint 只查变更文件。pi-runtime 不单独安装 ESLint，复用 nest-admin 的依赖与规则
//（见 pi-runtime/eslint.config.mjs）；nest-admin 未安装依赖时该项跳过。
function runtimeLint() {
  if (webMode)
    return { name: 'runtime:lint', status: 'skip', detail: '纯前端模式（--web）' }
  const eslint = join(root, 'nest-admin', 'node_modules', 'eslint', 'bin', 'eslint.js')
  if (!existsSync(eslint))
    return { name: 'runtime:lint', status: 'skip', detail: 'nest-admin 未安装依赖（pi-runtime lint 复用它）' }

  const files = changedFiles()
    .filter(file =>
      file.startsWith('pi-runtime/')
      && /\.(c|m)?[jt]s$/.test(file)
      && !/(^|\/)(node_modules|dist)\//.test(file)
      && existsSync(join(root, file)))
    .map(file => relative(join(root, 'pi-runtime'), join(root, file)))
  if (files.length === 0)
    return { name: 'runtime:lint', status: 'pass', detail: '无变更运行时文件' }

  const result = spawnSync(process.execPath, [eslint, '--quiet', ...files], {
    cwd: join(root, 'pi-runtime'),
    encoding: 'utf8',
  })
  if (result.status === 0)
    return { name: 'runtime:lint', status: 'pass', detail: `${files.length} 个变更文件` }
  return {
    name: 'runtime:lint',
    status: 'fail',
    detail: '在 pi-runtime 内运行 npm run lint 可查看完整报错',
    signal: result.signal,
    code: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

// 凭据扫描：复用 scripts/check-secrets.mjs，只把「文件:行 + 规则」带进汇总。
function secretsScan() {
  const script = join(root, 'scripts', 'check-secrets.mjs')
  if (!existsSync(script))
    return { name: 'secrets:scan', status: 'fail', detail: '缺少 scripts/check-secrets.mjs' }
  const args = [script]
  if (staged) args.push('--staged')
  else args.push('--base', diffBase)
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
  const output = (result.stdout || '').trim()
  const firstLine = output.split('\n')[0] || ''
  const clean = firstLine.replace(/^\[(?:PASS|FAIL)\] secrets:scan — /, '')
  if (result.status === 0)
    return { name: 'secrets:scan', status: 'pass', detail: clean }
  return {
    name: 'secrets:scan',
    status: 'fail',
    // 命中规则就是仓库内容问题，不参与失败归因
    known: 'regression',
    stdout: output.split('\n').slice(1).join('\n'),
    stderr: (result.stderr || '').trim(),
  }
}

// harness 自身判定逻辑的自测：版本范围解析、strict 语义与凭据扫描规则。
function harnessTests() {
  const files = ['scripts/lib/verify-policy.test.mjs', 'scripts/lib/secrets.test.mjs', 'scripts/lib/doctor-checks.test.mjs']
    .map((rel) => join(root, rel))
    .filter((abs) => existsSync(abs))
  if (files.length === 0)
    return { name: 'harness:test', status: 'skip', detail: '未找到 scripts/lib/*.test.mjs' }
  const result = spawnSync(process.execPath, ['--test', ...files], { cwd: root, encoding: 'utf8' })
  return {
    name: 'harness:test',
    status: result.status === 0 ? 'pass' : 'fail',
    detail: `${files.length} 个自测文件`,
    signal: result.signal,
    code: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

// nest-admin 单测（jest + ts-jest，配置见 nest-admin/package.json）。
// --changed / --staged（未指定 --all-tests）模式：只跑与改动源码相关的用例（jest --findRelatedTests），
// 避免每次付全量 96s 成本；--all-tests 可强制全量（CI 默认不带 --staged，天然全量）。
function apiTests() {
  if (webMode)
    return { name: 'api:test', status: 'skip', detail: '纯前端模式（--web）' }
  const jest = join(root, 'nest-admin', 'node_modules', 'jest', 'bin', 'jest.js')
  if (!existsSync(jest))
    return { name: 'api:test', status: 'skip', detail: 'nest-admin 未安装依赖' }

  let args = [jest, '--runInBand', '--silent']
  let detail
  const relatedMode = changedMode || (staged && !allTests)
  if (relatedMode) {
    const sources = relatedTestFiles(changedFiles(), 'nest-admin/src/').map(file =>
      relative(join(root, 'nest-admin'), join(root, file)))
    if (sources.length === 0) {
      // staged 模式必须返回 pass 而非 skip：strict 下 skip 被视为失败，无后端改动不该挡住提交
      return {
        name: 'api:test',
        status: 'pass',
        detail: staged ? '暂存区无后端源码改动，跳过单测（staged）' : '无相关后端源码改动（--changed）',
      }
    }
    args = [...args, '--findRelatedTests', ...sources]
    detail = `相关用例（${sources.length} 个改动源码，${staged ? 'staged' : '--changed'}）`
  }
  const result = spawnSync(process.execPath, args, {
    cwd: join(root, 'nest-admin'),
    encoding: 'utf8',
  })
  return {
    name: 'api:test',
    status: result.status === 0 ? 'pass' : 'fail',
    detail,
    signal: result.signal,
    code: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

// nest-admin lint 覆盖变更文件，口径与 pre-commit 的 lint-staged 一致；
// 只查变更文件，避免被存量文件的格式债挡住。
function apiLint() {
  if (webMode)
    return { name: 'api:lint', status: 'skip', detail: '纯前端模式（--web）' }
  const eslint = join(root, 'nest-admin', 'node_modules', 'eslint', 'bin', 'eslint.js')
  if (!existsSync(eslint))
    return { name: 'api:lint', status: 'skip', detail: 'nest-admin 未安装依赖' }

  const files = changedFiles().filter(file =>
    file.startsWith('nest-admin/')
    && /\.(c|m)?[jt]s$/.test(file)
    && !/(^|\/)(node_modules|dist)\//.test(file)
    && existsSync(join(root, file)))
  if (files.length === 0)
    return { name: 'api:lint', status: 'pass', detail: '无变更后端文件' }

  const relativeFiles = files.map(file => relative(join(root, 'nest-admin'), join(root, file)))
  const batches = []
  for (let index = 0; index < relativeFiles.length; index += 20)
    batches.push(relativeFiles.slice(index, index + 20))

  const failures = []
  for (const batch of batches) {
    const result = spawnSync(process.execPath, [eslint, '--quiet', ...batch], {
      cwd: join(root, 'nest-admin'),
      encoding: 'utf8',
    })
    if (result.status !== 0)
      failures.push(`${result.stdout || ''}${result.stderr || ''}`.trim())
  }
  return failures.length
    ? { name: 'api:lint', status: 'fail', stdout: failures.join('\n') }
    : { name: 'api:lint', status: 'pass', detail: `${relativeFiles.length} 个变更文件` }
}

// 前端 lint 只覆盖新增源码；存量文件的格式债见 docs/runbooks/verify.md。
function webLint() {
  const eslint = join(root, 'web-2', 'node_modules', 'eslint', 'bin', 'eslint.js')
  if (!existsSync(eslint))
    return { name: 'web:lint', status: 'skip', detail: 'web-2 未安装依赖' }

  const files = addedFiles().filter(file =>
    file.startsWith('web-2/src/')
    && /\.(m?[jt]sx?|vue)$/.test(file)
    && existsSync(join(root, file)))
  if (files.length === 0)
    return { name: 'web:lint', status: 'pass', detail: '无新增前端文件' }

  const relativeFiles = files.map(file => relative(join(root, 'web-2'), join(root, file)))
  const batches = []
  for (let index = 0; index < relativeFiles.length; index += 20)
    batches.push(relativeFiles.slice(index, index + 20))

  const failures = []
  for (const batch of batches) {
    const result = spawnSync(process.execPath, [eslint, '--quiet', ...batch], {
      cwd: join(root, 'web-2'),
      encoding: 'utf8',
    })
    if (result.status !== 0)
      failures.push(`${result.stdout || ''}${result.stderr || ''}`.trim())
  }
  return failures.length
    ? { name: 'web:lint', status: 'fail', stdout: failures.join('\n') }
    : { name: 'web:lint', status: 'pass', detail: `${relativeFiles.length} 个新增文件` }
}

// ---- 执行与汇总 ---------------------------------------------------------

const lines = []
/** 没通过的检查：{ name, kind, reason, hint }，kind 取 regression / env / unknown，见 classifyFailure()。 */
const failures = []
/** 提交时只提示、不拦截的文档类检查。 */
const warnings = []

function fail(name, verdict) {
  failures.push({ name, kind: verdict.kind, reason: verdict.reason, hint: verdict.hint })
}

/** 文档类检查在提交时不拦：打印问题但不算失败，`npm run verify` 仍会拦。 */
function warn(name, errors) {
  warnings.push(name)
  lines.push(`[WARN] ${name} — 文档问题，提交时只提示；npm run verify 会按失败处理`)
  for (const err of errors) lines.push('  - ' + err)
}

const pre = preflight()
if (pre.status !== 'pass') {
  console.log(`[FAIL] ${pre.name} — ${pre.detail}`)
  console.error(`\nverify 失败：环境 1 项（runtime:preflight：${pre.reason || '无法校验运行时'}）`)
  process.exit(1)
}
lines.push(`[PASS] ${pre.name} — ${pre.detail}`)

const structure = checkStructure()
const orphans = checkOrphans()
const structureErrors = [...structure.errors, ...orphans.errors]

// 文档、执行卡、简报、凭据这些规则类检查失败，原因只可能是仓库内容，直接算回归。
if (structureErrors.length > 0) {
  if (staged) {
    warn('docs:structure', structureErrors)
  } else {
    fail('docs:structure', { kind: 'regression' })
    lines.push(`[FAIL] docs:structure`)
    for (const err of structureErrors) lines.push('  - ' + err)
  }
} else {
  lines.push(`[PASS] docs:structure — ${structure.files} 个受管文档，${structure.linkCount} 条相对链接可解析；docs/ 共 ${orphans.total} 个文档，全部可从入口点到`)
}

const card = checkExecutionCard()
if (card.errors.length > 0) {
  if (staged) {
    warn('agents:card', card.errors)
  } else {
    fail('agents:card', { kind: 'regression' })
    lines.push('[FAIL] agents:card')
    for (const err of card.errors) lines.push('  - ' + err)
  }
} else {
  lines.push('[PASS] agents:card — 执行卡 / 冲突裁决 / MUST·ASK·NEVER 齐全')
}

if (!docsOnly) {
  const tasks = checkTasks()
  if (tasks.errors.length > 0) {
    if (staged) {
      warn('tasks:gate', tasks.errors)
    } else {
      fail('tasks:gate', { kind: 'regression' })
      lines.push('[FAIL] tasks:gate')
      for (const err of tasks.errors) lines.push('  - ' + err)
    }
  } else {
    const scope = staged ? '已暂存变更' : `工作区 vs ${diffBase}`
    const note = tasks.big ? '，大改动已附任务简报' : ''
    lines.push(`[PASS] tasks:gate — ${tasks.count} 份简报；${scope}代码 ${tasks.stats.files} 个文件 / ${tasks.stats.lines} 行${note}`)
  }

  const changedScope = changedMode ? scopeOfChanged(changedFiles()) : null
  const steps = [
    secretsScan(),
    skipIfUntouched('api:typecheck', !changedScope || changedScope.api, () =>
      runStep('api:typecheck', join(root, 'nest-admin', 'node_modules', 'typescript', 'bin', 'tsc'), ['-p', 'tsconfig.json', '--noEmit'], join(root, 'nest-admin'))),
    apiLint(),
    apiTests(),
    skipIfUntouched('runtime:typecheck', !changedScope || changedScope.runtime, () =>
      runStep('runtime:typecheck', join(root, 'pi-runtime', 'node_modules', 'typescript', 'bin', 'tsc'), ['--noEmit'], join(root, 'pi-runtime'))),
    runtimeLint(),
    skipIfUntouched('runtime:test', !changedScope || changedScope.runtime, () => runtimeTests()),
    webLint(),
    harnessTests(),
  ]
  for (const step of steps) {
    if (step.status === 'pass') {
      lines.push(`[PASS] ${step.name}${step.detail ? ` — ${step.detail}` : ''}`)
      continue
    }
    const verdict = classifyFailure(step, { strict })
    if (verdict.kind === 'skip') {
      lines.push(`[SKIP] ${step.name} — ${step.detail}`)
      continue
    }
    fail(step.name, verdict)
    lines.push(verdict.kind === 'env'
      ? `[FAIL] ${step.name} — 【环境】${verdict.reason}；修法：${verdict.hint}`
      : `[FAIL] ${step.name}`)
    if (verdict.note) lines.push('  - ' + verdict.note)
    if (verdict.kind === 'unknown') lines.push('  - 未归类：输出里既没有测试失败汇总，也没有环境特征，先按代码问题排查')
    if (step.stdout) lines.push(step.stdout)
    if (step.stderr) lines.push(step.stderr)
  }
}

console.log(lines.join('\n'))
if (failures.length > 0) {
  const ofKind = kind => failures.filter(item => item.kind === kind)
  const KIND_LABEL = { regression: '代码/文档回归', env: '环境', unknown: '未归类' }
  const summary = ['regression', 'env', 'unknown']
    .filter(kind => ofKind(kind).length > 0)
    .map(kind => `${KIND_LABEL[kind]} ${ofKind(kind).length} 项（${ofKind(kind).map(item => item.name).join('、')}）`)
  console.error(`\nverify 失败：${summary.join('；')}`)
  for (const hint of [...new Set(ofKind('env').map(item => item.hint).filter(Boolean))])
    console.error(`  → ${hint}`)
  process.exit(1)
}
const modeLabel = [docsOnly && 'docs', webMode && 'web', changedMode && 'changed', strict && 'strict'].filter(Boolean).join(',')
console.log(`\nverify${modeLabel ? `(${modeLabel})` : ''} 通过`)
if (warnings.length > 0) {
  console.log(`另有 ${warnings.length} 项文档问题只提示未拦截（${warnings.join('、')}）：提交不受影响，运行 npm run verify 会按失败处理。`)
}
