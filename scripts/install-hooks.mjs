// 启用仓库级 git 钩子：core.hooksPath 指向 .githooks，并确保 pre-commit 带可执行位。
//
// 用法：npm run hooks:install

import { spawnSync } from 'node:child_process'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const hook = join(root, '.githooks', 'pre-commit')

function git(args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' })
}

const set = git(['config', 'core.hooksPath', '.githooks'])
if (set.status !== 0) {
  console.error(`[FAIL] hooks:install — 设置 core.hooksPath 失败: ${(set.stderr || '').trim()}`)
  process.exit(1)
}

try {
  chmodSync(hook, 0o755)
} catch (error) {
  console.error(`[WARN] hooks:install — chmod 失败（Windows 可忽略）: ${error.message}`)
}

// Windows 上 chmod 不改变 git 索引里的可执行位，需要显式记录。
const tracked = git(['ls-files', '-s', '.githooks/pre-commit'])
const entry = tracked.status === 0 ? tracked.stdout.trim() : ''
if (entry && !entry.startsWith('100755')) {
  const chmod = git(['update-index', '--chmod=+x', '.githooks/pre-commit'])
  if (chmod.status !== 0) {
    console.error(`[FAIL] hooks:install — 记录可执行位失败: ${(chmod.stderr || '').trim()}`)
    process.exit(1)
  }
}

console.log('[PASS] hooks:install — core.hooksPath=.githooks；pre-commit 已启用')
