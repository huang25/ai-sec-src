// 文档校验辅助：供 scripts/verify.mjs 使用。零依赖、可复用。
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage'])

/** 递归收集目录下所有 .md 文件（排序稳定）。 */
export function walkMarkdown(root) {
  const out = []
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(join(dir, entry.name))
      } else if (entry.name.endsWith('.md')) {
        out.push(join(dir, entry.name))
      }
    }
  }
  visit(root)
  return out.sort()
}

/** 去掉围栏代码块，避免把示例代码里的伪链接当成真链接。 */
export function stripCodeFences(md) {
  return md.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
}

/** 提取内联链接目标（不含 http(s)/mailto/#锚点，去 fragment/query；图片不计）。 */
export function extractLinks(md) {
  const text = stripCodeFences(md)
  const re = /(!?)\[[^\]]*\]\(([^)]+)\)/g
  const links = []
  let match
  while ((match = re.exec(text))) {
    if (match[1] === '!') continue
    let target = match[2].trim()
    if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
    target = target.split('#')[0].split('?')[0].trim()
    if (target === '') continue
    if (/^(https?:|mailto:)/i.test(target)) continue
    links.push(target)
  }
  return links
}

/** 把链接目标按所在文件解析为绝对路径。 */
export function resolveLink(fromFile, target) {
  return resolve(dirname(fromFile), target)
}

/** 提取 markdown 标题文本。 */
export function headings(md) {
  return stripCodeFences(md)
    .split(/\r?\n/)
    .filter((line) => /^#{1,6}\s+/.test(line))
    .map((line) => line.replace(/^#{1,6}\s+/, '').trim())
}

/** 解析 SKILL.md frontmatter 文本。 */
export function frontmatter(md) {
  const match = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  return match ? match[1] : ''
}
