// 凭据扫描入口：只扫「本次新增的行」，只报「文件:行 + 规则名」，绝不回显命中内容。
//
// 用法：
//   node scripts/check-secrets.mjs               # 工作区相对基线（默认 HEAD）的新增行 + 未跟踪文件全文
//   node scripts/check-secrets.mjs --staged      # 只扫暂存区的新增行（pre-commit 用）
//   node scripts/check-secrets.mjs --base origin/main
//
// 退出码：0 无命中；1 有命中。零依赖，不影响依赖未安装的仓库。

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isScannable, scanLine } from './lib/secrets.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const argv = process.argv.slice(2)
const staged = argv.includes('--staged')
const baseIndex = argv.indexOf('--base')
const base = baseIndex >= 0 && argv[baseIndex + 1]
  ? argv[baseIndex + 1]
  : (process.env.VERIFY_DIFF_BASE || 'HEAD')

const MAX_BYTES = 2 * 1024 * 1024

function git(args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' })
}

function gitLines(args) {
  const result = git([...args, '-z'])
  if (result.status !== 0) return []
  return (result.stdout || '').split('\0').map((item) => item.trim()).filter(Boolean)
}

function trackedChanged() {
  return staged
    ? gitLines(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    : gitLines(['diff', '--name-only', '--diff-filter=ACMR', base])
}

function untrackedFiles() {
  return staged ? [] : gitLines(['ls-files', '--others', '--exclude-standard'])
}

// 只取 diff 中新增的行（+ 行），行号以新文件为准。存量行不参与判定。
function addedLines(file) {
  const args = staged
    ? ['diff', '--cached', '-U0', '--no-color', '--', file]
    : ['diff', '-U0', '--no-color', base, '--', file]
  const result = git(args)
  if (result.status !== 0) return []
  const added = []
  let newLine = 0
  for (const raw of (result.stdout || '').split('\n')) {
    if (raw.startsWith('+++ ') || raw.startsWith('--- ')) continue
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) {
      newLine = Number(hunk[1])
      continue
    }
    if (newLine > 0 && raw.startsWith('+')) {
      added.push({ line: newLine, text: raw.slice(1) })
      newLine++
    }
  }
  return added
}

function fullFile(file) {
  const abs = join(root, file)
  if (!existsSync(abs) || !statSync(abs).isFile()) return []
  if (statSync(abs).size > MAX_BYTES) return []
  const content = readFileSync(abs, 'utf8')
  if (content.includes('\0')) return []
  return content.split('\n').map((text, index) => ({ line: index + 1, text }))
}

const findings = []
let scanned = 0

function scan(file, lines) {
  if (lines.length === 0) return
  scanned++
  const relative = file.replace(/\\/g, '/')
  for (const { line, text } of lines) {
    for (const finding of scanLine(text))
      findings.push({ file: relative, line, column: finding.column, rule: finding.rule })
  }
}

for (const file of trackedChanged().filter(isScannable)) scan(file, addedLines(file))
for (const file of untrackedFiles().filter(isScannable)) scan(file, fullFile(file))

if (findings.length === 0) {
  console.log(`[PASS] secrets:scan — ${scanned} 个文件的新增内容无命中`)
  process.exit(0)
}

console.log(`[FAIL] secrets:scan — ${findings.length} 处疑似凭据（只报位置，不回显内容）`)
for (const finding of findings)
  console.log(`  - ${finding.file}:${finding.line}:${finding.column} [${finding.rule}]`)
console.log('处理方式：把值换成占位符或移入被 gitignore 的凭据文件；历史中的真实凭据需要轮换。')
process.exit(1)
