// pi-runtime 不单独安装 ESLint：直接复用后端的依赖与规则（@antfu/eslint-config 在 nest-admin 里）。
//
// 规则只在 nest-admin/eslint-config.mjs 维护一份，这里只做一件事：关掉不适用于 pi-runtime 的规则。
// 门禁只查改动的文件（npm run verify 的 runtime:lint）；全量自查：npm run lint
import config from '../nest-admin/eslint.config.mjs'

// 后端导出的是 antfu 的链式包装，展开后才是扁平配置数组
const base = await config

const DISABLED_RULES = [
  // 排版：pi-runtime 现有代码是 tab + 分号 + 双引号风格，与后端要求的相反。
  // 按后端排版启用，26 个文件共约 8900 处差异，任何一次改动都要整文件重排，所以排版不在这里强制。
  /^(?:style|antfu|perfectionist|format)\//,
  // 写法偏好：选另一种写法并不是错
  /^(?:ts\/consistent-type-definitions|ts\/method-signature-style|ts\/member-delimiter-style|import\/consistent-type-specifier-style|one-var|regexp\/prefer-w|regexp\/use-ignore-case)$/,
  // 不适用：pi-runtime 的单测用 node --test，ESM 下必须从 node:test 导入
  /^test\/no-import-node-test$/,
]

export default base.map((entry) => {
  if (typeof entry !== 'object' || entry === null || !entry.rules)
    return entry
  const rules = {}
  for (const [name, value] of Object.entries(entry.rules)) {
    if (!DISABLED_RULES.some(pattern => pattern.test(name)))
      rules[name] = value
  }
  return { ...entry, rules }
})
