/**
 * SQL 解析工具：从 SELECT 文本中提取命名参数（入参）与输出列（出参）。
 * 供「新建/编辑能力」页的「解析」按钮使用，纯前端实现，无需连接数据库。
 *
 * 入参规则与后端执行器一致：仅提取 :name 命名占位（如 WHERE month = :month）。
 * 后端只对 :name 做绑定与可选条件剪枝，WHERE 中的裸列名不会成为绑定参数，
 * 因此不再把条件列混入入参，避免“勾了却不起作用”的误导。
 *
 * 出参规则：取最外层（括号深度 0）主 SELECT 的列清单，按顶层逗号切分逐列解析，
 * 支持：AS 别名（含引号别名）、无 AS 尾随别名（count(*) cnt）、CAST/CASE 等含
 * 内部 AS 的表达式、表前缀列 t.col、DISTINCT、CTE（WITH ... AS (...)）、
 * 子查询、UNION（取第一段）等形态；SELECT * / t.* 无法推断具体列名，记为告警。
 */

export interface ParsedSqlResult {
  /** 入参：SQL 中出现的命名参数名（去重，保持出现顺序） */
  inputs: string[]
  /** 出参：SELECT 输出列名（去重，保持出现顺序） */
  outputs: string[]
  /** 解析过程中的告警提示（如 SELECT * 无法推断列名、表达式列缺别名） */
  warnings: string[]
}

/* ------------------------------------------------------------------ *
 * 一、SQL 噪声清理（单遍扫描，避免字符串里的注释符/引号被误伤）
 * ------------------------------------------------------------------ */

/**
 * 单遍扫描：移除 -- 行注释与块注释，把字符串字面量折叠为 ''，
 * 保留双引号/反引号/方括号标识符原样（内部可能含 AS/FROM 等词，需跳过内容）。
 * 顺序安全：字符串内的 --、斜杠等不会破坏解析（对比正则多 pass 的写法）。
 */
function stripSqlNoise(sql: string): string {
  const out: string[] = []
  const n = sql.length
  let i = 0
  while (i < n) {
    const ch = sql[i]
    // 行注释：吞到行尾但保留换行，维持后续行号结构
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') {
        i++
      }
      continue
    }
    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2)
      out.push(' ')
      i = j === -1 ? n : j + 2
      continue
    }
    // 单引号字符串（标准 SQL 的 '' 转义），折叠为空串占位
    if (ch === '\'') {
      let j = i + 1
      while (j < n) {
        if (sql[j] === '\'') {
          if (sql[j + 1] === '\'') {
            j += 2
            continue
          }
          break
        }
        j++
      }
      out.push('\'\'')
      i = Math.min(j + 1, n)
      continue
    }
    // 双引号 / 反引号 / 方括号标识符：整体保留
    if (ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch
      let j = i + 1
      while (j < n && sql[j] !== close) {
        j++
      }
      const end = Math.min(j + 1, n)
      out.push(sql.slice(i, end))
      i = end
      continue
    }
    // PostgreSQL $tag$ ... $tag$ / $$ ... $$ 字符串
    if (ch === '$') {
      const m = /^\$[a-zA-Z_][a-zA-Z0-9_]*\$|^\$\$/.exec(sql.slice(i))
      if (m) {
        const tag = m[0]
        const end = sql.indexOf(tag, i + tag.length)
        out.push('\'\'')
        i = end === -1 ? n : end + tag.length
        continue
      }
    }
    out.push(ch)
    i++
  }
  return out.join('')
}

/* ------------------------------------------------------------------ *
 * 二、轻量词法辅助
 * ------------------------------------------------------------------ */

const isWordChar = (ch: string) => /[a-zA-Z0-9_$]/.test(ch)

/** 从位置 i 读取一个完整单词（标识符/关键字），i 必须是单词起始 */
function scanWord(text: string, i: number): { word: string, end: number } {
  let j = i + 1
  while (j < text.length && isWordChar(text[j])) {
    j++
  }
  return { word: text.slice(i, j), end: j }
}

/** 从文本末尾反向读取一个完整单词 */
function scanWordBack(text: string): string {
  let i = text.length - 1
  while (i >= 0 && isWordChar(text[i])) {
    i--
  }
  return text.slice(i + 1)
}

/**
 * 跳过引号包裹的内容（字符串 '' 已折叠为两个引号，标识符保留原样）。
 * 返回引号闭合后的下一个位置。
 */
function skipQuoted(text: string, i: number): number {
  const close = text[i]
  let j = i + 1
  while (j < text.length && text[j] !== close) {
    j++
  }
  return Math.min(j + 1, text.length)
}

/* ------------------------------------------------------------------ *
 * 三、入参：:name 命名参数
 * ------------------------------------------------------------------ */

/**
 * 提取命名参数 :name，与后端 collectOracleParamNames 的行为保持一致：
 * - 跳过注释与字符串字面量（stripSqlNoise 已处理）
 * - 跳过 PostgreSQL 的 :: 类型转换
 * - 参数名以字母/下划线开头，如 :month、:start_date、:ids
 */
function parseNamedParams(cleaned: string): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  // 负向后视排除 ::type；前一个字符若是单词字符（如 a:b）也排除，避免误判
  const re = /(?<![\w:]):([a-zA-Z_][a-zA-Z0-9_]*)/g
  let match: RegExpExecArray | null = re.exec(cleaned)
  while (match !== null) {
    const name = match[1]
    if (!seen.has(name)) {
      seen.add(name)
      result.push(name)
    }
    match = re.exec(cleaned)
  }
  return result
}

/* ------------------------------------------------------------------ *
 * 四、出参：最外层主 SELECT 列清单
 * ------------------------------------------------------------------ */

interface MainSelectRange {
  /** SELECT 关键字后（列清单起点） */
  listStart: number
  /** 顶层 FROM 位置，-1 表示无 FROM（如 SELECT 1） */
  fromIdx: number
  /** 语句终点（; 或文本末尾），无 FROM 时作为列清单终点 */
  stmtEnd: number
}

/**
 * 定位最外层主 SELECT 的列清单范围：
 * - 只认括号深度 0 的 SELECT / FROM，子查询、CTE 体（WITH x AS (...)）、
 *   函数内的 from（如 extract(epoch from ...)）均在深度 ≥1，不会误命中
 * - 遇到 ; 视为语句结束（只解析第一条语句）
 * - UNION 后的第二段 SELECT 同深度，但 FROM 已在第一段命中，天然取第一段
 */
function findMainSelectRange(text: string): MainSelectRange | null {
  const n = text.length
  let depth = 0
  let i = 0
  let listStart = -1
  while (i < n) {
    const ch = text[i]
    if (ch === '(') {
      depth++
      i++
      continue
    }
    if (ch === ')') {
      depth--
      i++
      continue
    }
    if (ch === ';') {
      break
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipQuoted(text, i)
      continue
    }
    if (ch === '[') {
      const j = text.indexOf(']', i + 1)
      i = j === -1 ? n : j + 1
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const { word, end } = scanWord(text, i)
      const upper = word.toUpperCase()
      if (depth === 0) {
        if (upper === 'SELECT' && listStart === -1) {
          listStart = end
          i = end
          continue
        }
        if (upper === 'FROM' && listStart !== -1) {
          return { listStart, fromIdx: i, stmtEnd: n }
        }
      }
      i = end
      continue
    }
    i++
  }
  if (listStart !== -1) {
    return { listStart, fromIdx: -1, stmtEnd: n }
  }
  return null
}

/** 按顶层逗号切分（忽略括号与引号内的逗号） */
function splitTopLevel(input: string, separator = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = skipQuoted(input, i)
      current += input.slice(i, end)
      i = end - 1
      continue
    }
    if (ch === '[') {
      const j = input.indexOf(']', i + 1)
      const end = j === -1 ? input.length : j + 1
      current += input.slice(i, end)
      i = end - 1
      continue
    }
    if (ch === '(') {
      depth++
    }
    else if (ch === ')') {
      depth--
    }
    if (ch === separator && depth === 0) {
      parts.push(current)
      current = ''
    }
    else {
      current += ch
    }
  }
  parts.push(current)
  return parts
}

/** 去掉标识符两侧的引号（双引号 / 反引号 / 方括号） */
function unquoteIdent(name: string): string {
  return name
    .replace(/^"([^"]*)"$/, '$1')
    .replace(/^`([^`]*)`$/, '$1')
    .replace(/^\[([^\]]*)\]$/, '$1')
}

/** 查找表达式里括号深度为 0 的最后一个 AS 关键字位置，找不到返回 -1 */
function findLastTopLevelAs(seg: string): number {
  let depth = 0
  let i = 0
  let last = -1
  while (i < seg.length) {
    const ch = seg[i]
    if (ch === '(') {
      depth++
      i++
      continue
    }
    if (ch === ')') {
      depth--
      i++
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipQuoted(seg, i)
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const { word, end } = scanWord(seg, i)
      if (depth === 0 && word.toUpperCase() === 'AS') {
        last = i
      }
      i = end
      continue
    }
    i++
  }
  return last
}

/** 校验 AS 后是否为合法别名（标识符或引号标识符），是则返回去引号别名 */
function resolveAliasAfterAs(seg: string, asIdx: number): string | null {
  const rest = seg.slice(asIdx + 2).trim()
  const m = rest.match(/^(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([a-zA-Z_][a-zA-Z0-9_]*))$/)
  if (!m) {
    return null
  }
  return m[1] || m[2] || m[3] || m[4]
}

/**
 * 解析单个 SELECT 列表达式的输出列名。
 * 返回 null 表示无法推断（如无别名的函数/表达式），调用方记入告警。
 */
function resolveColumn(expr: string, warnings: string[]): string | null {
  let seg = expr.trim().replace(/^,+|,+$/g, '').trim()
  if (!seg || seg === '*') {
    return null
  }
  // 去掉前导 DISTINCT / ALL / TOP n（SQL Server）
  seg = seg.replace(/^(DISTINCT|ALL)\s+/i, '').replace(/^TOP\s+\d+\s+/i, '')
  if (!seg || seg === '*') {
    return null
  }

  // SELECT * / t.*：无法推断具体列名
  if (/^(?:\*|(?:[a-zA-Z_][\w$]*|"[^"]+"|`[^`]+`|\[[^\]]+\])\.\*)$/.test(seg)) {
    if (!warnings.some(w => w.includes('*'))) {
      warnings.push('SQL 中存在 * 通配列（如 SELECT *），无法自动推断具体列名，请手动核对出参')
    }
    return null
  }

  // 顶层 AS 别名（CAST(x AS type) 的 AS 在括号内，不会被误认）
  const asIdx = findLastTopLevelAs(seg)
  if (asIdx !== -1) {
    return resolveAliasAfterAs(seg, asIdx)
  }

  // 两段/三段限定名：t.col / "s"."t"."c" → 取最后一段
  const qualified = seg.match(/^((?:[a-zA-Z_][\w$]*|"[^"]+"|`[^`]+`|\[[^\]]+\])\.)+((?:[a-zA-Z_][\w$]*)|"[^"]+"|`[^`]+`|\[[^\]]+\])$/)
  if (qualified) {
    return unquoteIdent(qualified[2])
  }

  // 纯列名（含带引号）
  const plain = seg.match(/^(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|[a-zA-Z_][\w$]*)$/)
  if (plain) {
    return plain[1] || plain[2] || plain[3] || seg
  }

  // 无 AS 的尾随别名：仅当尾随标识符前是完整表达式的结尾，说明不是表达式的一部分
  // 如 count(*) cnt、CASE ... END flag、"col" alias、u.created_at createdAt；
  // 避免把 a + b 的 b 误判为别名
  const trailing = seg.match(/\s+([a-zA-Z_][\w$]*|"[^"]+"|`[^`]+`|\[[^\]]+\])$/)
  if (trailing) {
    const before = seg.slice(0, trailing.index ?? 0).trimEnd()
    const lastCh = before[before.length - 1] ?? ''
    const part = '(?:[a-zA-Z_][\\w$]*|"[^"]+"|`[^`]+`|\\[[^\\]]+\\])'
    const lastChIsExprEnd = lastCh === ')' || lastCh === '"' || lastCh === '`' || lastCh === ']'
    // 别名前是完整列引用（纯列名或限定名）→ 尾随标识符必是别名
    const beforeIsColumnRef = new RegExp(`^${part}(\\.${part})*$`).test(before)
    if (lastChIsExprEnd || beforeIsColumnRef) {
      return unquoteIdent(trailing[1])
    }
    // CASE ... END alias：END 是单词结尾
    if (isWordChar(lastCh) && scanWordBack(before).toUpperCase() === 'END') {
      return unquoteIdent(trailing[1])
    }
  }

  // 兜底：无法推断别名的表达式（函数调用、四则运算等）
  const shown = seg.length > 40 ? `${seg.slice(0, 40)}…` : seg
  warnings.push(`出参列「${shown}」是表达式且未加别名，已跳过；建议在 SQL 中加 AS 别名`)
  return null
}

/* ------------------------------------------------------------------ *
 * 五、对外入口
 * ------------------------------------------------------------------ */

/** 提取入参：仅 :name 命名参数（与后端执行器的绑定行为一致） */
export function parseInputParams(sql: string): string[] {
  return parseNamedParams(stripSqlNoise(sql))
}

/** 提取 SELECT 输出列（取最外层主 SELECT 的列清单），附带告警说明 */
export function parseOutputColumns(sql: string): { columns: string[], warnings: string[] } {
  const cleaned = stripSqlNoise(sql)
  const warnings: string[] = []
  const range = findMainSelectRange(cleaned)
  if (!range) {
    warnings.push('未识别到 SELECT 查询语句，无法解析出参')
    return { columns: [], warnings }
  }
  const listEnd = range.fromIdx === -1 ? range.stmtEnd : range.fromIdx
  const selectPart = cleaned.slice(range.listStart, listEnd)
  if (!selectPart.trim()) {
    return { columns: [], warnings }
  }

  const result: string[] = []
  const seen = new Set<string>()
  for (const expr of splitTopLevel(selectPart, ',')) {
    const col = resolveColumn(expr, warnings)
    if (col && !seen.has(col)) {
      seen.add(col)
      result.push(col)
    }
  }
  return { columns: result, warnings }
}

/** 综合解析：一次性得到入参、出参与告警 */
export function parseSql(sql: string): ParsedSqlResult {
  const { columns, warnings } = parseOutputColumns(sql)
  return {
    inputs: parseInputParams(sql),
    outputs: columns,
    warnings,
  }
}
