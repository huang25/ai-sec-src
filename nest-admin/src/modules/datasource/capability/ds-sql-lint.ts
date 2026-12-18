import { BadRequestException } from '@nestjs/common'

/**
 * SQL 保存前的轻量正则预检（连库执行之前筛掉明显的低级错误）。
 *
 * 设计原则：只报"确定错误且常见"的写法，宁可漏报绝不误报——
 * 漏报由后续 prepareSql 静态改写 + 真实连库执行兜底，误报会让合法 SQL 存不进去。
 *
 * 关键做法：先用词法扫描把字符串字面量 / 注释 / 引号标识符屏蔽掉（字符串换成一个值占位，
 * 因为它们本身是一个合法 token，不能简单抹成空白，否则 SELECT 'WHERE' FROM t 会被误判成 SELECT FROM），
 * 之后所有正则只在屏蔽后的文本上运行，避免字符串 / 注释里的关键字和标点触发规则。
 */

interface LintLexResult {
  masked: string
  /** 是否出现过反引号标识符（mysql 合法、pg/oracle 不支持） */
  sawBacktick: boolean
  /** 未闭合的引号字符，空表示正常 */
  unclosedQuote: string
}

/** 把区间 [from, to) 抹成空白，换行符保留（维持行数，便于定位） */
function blankRange(chars: string[], from: number, to: number): void {
  for (let i = from; i < to; i++) {
    if (chars[i] !== '\n')
      chars[i] = ' '
  }
}

/**
 * 词法屏蔽：注释整段抹成空白；字符串 / 引号标识符抹成"一个值占位 + 空白"，
 * 使其不再参与关键字正则，但仍是一个合法 token。
 */
function maskLiteralsAndComments(sql: string, dbType: string): LintLexResult {
  const chars = sql.split('')
  const n = sql.length
  let i = 0
  let sawBacktick = false

  while (i < n) {
    const c = sql[i]
    const next = sql[i + 1]

    // 行注释 --（SQL 标准及三库均支持；宽松处理，漏报由连库兜底）
    if (c === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') {
        chars[i] = ' '
        i++
      }
      continue
    }
    // mysql 的 # 行注释
    if (c === '#' && dbType === 'mysql') {
      while (i < n && sql[i] !== '\n') {
        chars[i] = ' '
        i++
      }
      continue
    }
    // 块注释 /* */
    if (c === '/' && next === '*') {
      blankRange(chars, i, i + 2)
      i += 2
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] !== '\n')
          chars[i] = ' '
        i++
      }
      if (i < n) {
        blankRange(chars, i, i + 2)
        i += 2
      }
      continue
    }
    // 单引号字符串：'' 自转义；mysql 额外支持 \' 转义
    if (c === '\'') {
      chars[i] = '0'
      i++
      let closed = false
      while (i < n) {
        if (sql[i] === '\'') {
          if (sql[i + 1] === '\'') {
            blankRange(chars, i, i + 2)
            i += 2
            continue
          }
          chars[i] = ' '
          i++
          closed = true
          break
        }
        if (dbType === 'mysql' && sql[i] === '\\' && i + 1 < n) {
          blankRange(chars, i, i + 2)
          i += 2
          continue
        }
        if (sql[i] !== '\n')
          chars[i] = ' '
        i++
      }
      if (!closed)
        return { masked: chars.join(''), sawBacktick, unclosedQuote: '\'' }
      continue
    }
    // 双引号：pg/oracle 标识符、mysql 字符串；"" 自转义
    if (c === '"') {
      chars[i] = '0'
      i++
      let closed = false
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            blankRange(chars, i, i + 2)
            i += 2
            continue
          }
          chars[i] = ' '
          i++
          closed = true
          break
        }
        if (sql[i] !== '\n')
          chars[i] = ' '
        i++
      }
      if (!closed)
        return { masked: chars.join(''), sawBacktick, unclosedQuote: '"' }
      continue
    }
    // 反引号标识符（mysql）：`` 自转义；记录出现过，供 pg/oracle 报错
    if (c === '`') {
      sawBacktick = true
      chars[i] = '0'
      i++
      let closed = false
      while (i < n) {
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') {
            blankRange(chars, i, i + 2)
            i += 2
            continue
          }
          chars[i] = ' '
          i++
          closed = true
          break
        }
        if (sql[i] !== '\n')
          chars[i] = ' '
        i++
      }
      if (!closed)
        return { masked: chars.join(''), sawBacktick, unclosedQuote: '`' }
      continue
    }
    i++
  }
  return { masked: chars.join(''), sawBacktick, unclosedQuote: '' }
}

/** 通用明显错误（三库一致） */
function checkCommonRules(masked: string, upper: string): string | null {
  // 中文 / 全角标点出现在代码区（字符串与注释已被屏蔽，不会误报）
  const fullWidth = masked.match(/[，；：（）【】？！＝＜＞“”‘’。、｛｝［］]/)
  if (fullWidth)
    return `包含中文或全角标点「${fullWidth[0]}」，请检查是否误从文档复制`

  // 括号不成对
  let depth = 0
  for (const ch of masked) {
    if (ch === '(') {
      depth++
    }
    else if (ch === ')') {
      if (depth === 0)
        return '括号不匹配：多余的 )'
      depth--
    }
  }
  if (depth > 0)
    return '括号不匹配：( 与 ) 数量不一致'

  const rules: Array<[RegExp, string]> = [
    [/\bSELECT\s+FROM\b/, 'SELECT 后缺少查询列'],
    [/\bFROM\s+(?:WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|GROUP|ORDER|HAVING|LIMIT|ON|UNION|,)(?:\s|$)/, 'FROM 后缺少表名'],
    [/\bFROM\s*$/, 'FROM 后缺少表名'],
    [/\b(?:JOIN|LEFT|RIGHT|INNER|OUTER|CROSS)\s*$/, 'JOIN 后缺少表名'],
    [/\bJOIN\s+ON\b/, 'JOIN 后缺少表名'],
    [/\b(?:WHERE|HAVING|ON|AND|OR)\s+(?:AND|OR|WHERE|GROUP|ORDER|HAVING|LIMIT|UNION)\b/, '存在空的 WHERE / AND / OR 条件'],
    [/\b(?:WHERE|HAVING|ON|AND|OR)\s*\)/, '存在空的 WHERE / AND / OR 条件'],
    [/\b(?:WHERE|HAVING|ON|AND|OR)\s*$/, '条件关键字后缺少表达式'],
    [/,\s*(?:,|FROM|WHERE|GROUP|ORDER|HAVING|LIMIT|\)|$)/, '存在多余逗号或空列'],
    [/(?:==|=<|=>|!>|!<)/, '存在重复或非法的比较运算符'],
    [/(?:>=|<=|<>|!=|=)\s*$/, '比较运算符后缺少值'],
  ]
  for (const [pattern, message] of rules) {
    if (pattern.test(upper))
      return message
  }
  return null
}

/** 按数据库方言适配的规则：只列各库明确不支持、且常见的写法 */
function checkDialectRules(dbType: string, upper: string, sawBacktick: boolean): string | null {
  const rules: Array<[boolean, RegExp, string]> = []

  if (dbType === 'oracle') {
    if (sawBacktick)
      return 'Oracle 不支持反引号标识符（`），请改用双引号或去掉'
    rules.push(
      [true, /\bLIMIT\s+(?:\d+|ALL|:|\?)/, 'Oracle 不支持 LIMIT，请使用 FETCH FIRST'],
      [true, /\bIFNULL\s*\(/, 'Oracle 不支持 IFNULL，请使用 NVL 或 COALESCE'],
      [true, /\bILIKE\b/, 'Oracle 不支持 ILIKE，请使用 UPPER/LOWER 配合 LIKE'],
      [true, /::/, 'Oracle 不支持 :: 类型转换语法'],
      [true, /\bDATE_FORMAT\s*\(/, 'Oracle 不支持 DATE_FORMAT，请使用 TO_CHAR'],
      [true, /\bGROUP_CONCAT\s*\(/, 'Oracle 不支持 GROUP_CONCAT，请使用 LISTAGG'],
      [true, /\bON\s+DUPLICATE\s+KEY\b/, 'ON DUPLICATE KEY 为 MySQL 专有语法'],
    )
  }
  else if (dbType === 'dm') {
    // 达梦兼容面广（同事 v12 实测：TOP N / CONNECT BY / MINUS / (+) / LIMIT a,b 均支持），
    // 不能套 Oracle 规则。按「只列明确不支持」原则只拦 Oracle 体系不会有的写法，其余交连库兜底。
    if (sawBacktick)
      return '达梦不支持反引号标识符（`），请改用双引号或去掉'
    rules.push(
      [true, /\bILIKE\b/, '达梦不支持 ILIKE，请使用 UPPER/LOWER 配合 LIKE'],
      [true, /::/, '达梦不支持 :: 类型转换语法'],
    )
  }
  else if (dbType === 'mysql') {
    rules.push(
      [true, /::/, 'MySQL 不支持 :: 类型转换语法'],
      [true, /\bFETCH\s+FIRST\b/, 'MySQL 不支持 FETCH FIRST，请使用 LIMIT'],
      [true, /\bILIKE\b/, 'MySQL 不支持 ILIKE，请使用 LIKE 配合大小写函数'],
      [true, /\bNVL\s*\(/, 'MySQL 不支持 NVL，请使用 IFNULL 或 COALESCE'],
      [true, /\(\+\)/, '(+) 为 Oracle 外连接语法，MySQL 不支持'],
    )
  }
  else if (dbType === 'postgres' || dbType === 'postgresql') {
    if (sawBacktick)
      return 'PostgreSQL 不支持反引号标识符（`），请改用双引号或去掉'
    rules.push(
      [true, /\bLIMIT\s+\d+\s*,\s*\d+/, 'PostgreSQL 不支持 LIMIT n, m 写法，请使用 LIMIT m OFFSET n'],
      [true, /\bIFNULL\s*\(/, 'PostgreSQL 不支持 IFNULL，请使用 COALESCE'],
      [true, /\bNVL\s*\(/, 'PostgreSQL 不支持 NVL，请使用 COALESCE'],
      [true, /\bDATE_FORMAT\s*\(/, 'PostgreSQL 不支持 DATE_FORMAT，请使用 TO_CHAR'],
      [true, /\bGROUP_CONCAT\s*\(/, 'PostgreSQL 不支持 GROUP_CONCAT，请使用 STRING_AGG'],
      [true, /\bON\s+DUPLICATE\s+KEY\b/, 'ON DUPLICATE KEY 为 MySQL 专有语法'],
      [true, /\(\+\)/, '(+) 为 Oracle 外连接语法，PostgreSQL 不支持'],
    )
  }

  for (const [, pattern, message] of rules) {
    if (pattern.test(upper))
      return message
  }
  return null
}

/**
 * 对外入口：命中任一明显错误即抛 BadRequestException（HTTP 400）。
 * 未命中不代表 SQL 一定正确——后续仍有 prepareSql 静态改写与真实连库执行兜底。
 */
export function lintSql(sql: string, dbType: string): void {
  const type = (dbType ?? '').toLowerCase()
  const lex = maskLiteralsAndComments(sql, type)
  if (lex.unclosedQuote)
    throw new BadRequestException(`SQL 预检未通过：${lex.unclosedQuote} 引号未闭合`)

  const upper = lex.masked.toUpperCase().replace(/\s+/g, ' ')
  const message = checkCommonRules(lex.masked, upper) ?? checkDialectRules(type, upper, lex.sawBacktick)
  if (message)
    throw new BadRequestException(`SQL 预检未通过：${message}`)
}
