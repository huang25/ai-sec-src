import { BadRequestException } from '@nestjs/common'
import { Parser } from 'node-sql-parser'

/**
 * 数据源能力的 SQL 预处理纯函数模块（无状态、无依赖注入，执行器与管理接口共用）。
 *
 * 职责链（完整 AST 链路，mysql / postgres）：
 *   只读白名单 → AST 解析 → 参数收集 → 三层校验与 default 填充
 *   → 可选条件剪枝（AST）→ 方言还原 → :name 占位符改写（mysql ? / pg $N）+ 数组展开
 *
 * 职责链（文本降级链路，oracle / dm；决策 v11：无可用 JS 解析库支持 Oracle 方言；
 * 决策 v12：达梦实测 33 样本否决 pg/mysql 方言 AST，走同一文本降级链路，
 * 但占位符改写分道——oracle 产 `:N` 位置序列，dm 保留 `:name` 走驱动原生命名绑定）：
 *   只读白名单 → 状态机文本级参数收集 → 三层校验与 default 填充
 *   → :name 占位符改写（oracle `:N` 位置绑定 / dm `:name` 命名绑定，数组参数展开为 `:name_N`）+ 无 AST，禁用剪枝
 *
 * 写链路（v13 决策 #1–#8，四库统一）：
 *   读写数据源（read_write = readwrite）下，首关键字 INSERT / UPDATE 的语句走写模式——
 *   写白名单（首关 INSERT/UPDATE、其余七词拒绝、分号拦截）→ 文本级 :name 收参
 *   → 三层校验与 default 填充（写语句不支持剪枝：未传必须有 default 否则报错）
 *   → 占位符改写复用既有状态机（mysql ? / pg $N / oracle :N / dm :name）。
 *   不做 astify→sqlify 全程重写（避免 sqlify 对 ODKU/VALUES 列表的不可控变换）；
 *   AST 仅用于 mysql/pg UPDATE 的 WHERE 树级校验与语法预检，
 *   oracle/dm UPDATE 用裸 WHERE 整词判定（文本链粗粒度已知取舍，决策 #4）。
 *   readonly 数据源一律走读链路（写语句在读白名单处被拒）。
 *
 * 参数语义（决策 v9）：
 *   未传参数 → 有 default 填 default；无 default 且 required 报错；
 *   无 default 且非 required → 剪掉 WHERE 中引用该参数的条件枝（仅 AST 链路；
 *   oracle 降级链路无 AST，可选参数必须带 default 或 required，未传即报错）。
 *   写语句同一参数语义但禁剪枝（决策 v13）：未传的可选参数一律报错。
 *   SQL 有占位符但 input_schema 未声明 → 报错（配置缺陷暴露）。
 *   剪枝仅作用于顶层 WHERE 树；LIMIT/OFFSET/CTE/子查询位置的未传参数一律报错（AST 链路）。
 */

/** 只读白名单：写操作关键字（词边界匹配，防误伤 create_time 等列名） */
const WRITE_KEYWORDS
  = ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'TRUNCATE', 'CREATE', 'GRANT', 'REVOKE']

/** db_type（sys_datasource）→ node-sql-parser database 选项（oracle 无对应方言，走文本降级链路） */
const PARSER_DB: Record<string, string> = {
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
}

/**
 * 文本降级链路明确开放的库（无 AST 解析方言，但执行器支持直连）。
 * 决策 v12：dm（达梦）加入——pg/mysql 方言实测否决（33 样本：TOP N/CONNECT BY/MINUS/(+)/LIMIT a,b
 * 解析失败面广，且 sqlify 全标识符引号化 + 无参系统函数引号化破坏语义）；
 * oracle 占位符产 `:N` 位置序列，dm 产 `:name` 命名绑定（决策 v12，待 DM 实库补验）。
 */
const TEXT_DB_TYPES = new Set(['oracle', 'dm'])

/** 走完整 AST 链路的库（有可用解析方言）；oracle 走文本降级链路，其余库类型一律拒绝 */
function isAstDbType(dbType: string): boolean {
  return PARSER_DB[(dbType ?? '').toLowerCase()] !== undefined
}

/** 是否为明确支持的库类型（AST 或文本降级任一） */
export function isSupportedDbType(dbType: string): boolean {
  const t = (dbType ?? '').toLowerCase()
  return PARSER_DB[t] !== undefined || TEXT_DB_TYPES.has(t)
}

/** 语句超时上限：四库统一 10s（决策 v11/v12；mysql max_execution_time / pg statement_timeout / oracle callTimeout / dm socketTimeout 由执行器下发） */
export const STATEMENT_TIMEOUT_MS = 10000

const parser = new Parser()

// ─────────────────────────── 类型定义 ───────────────────────────

/** 从 input_schema.properties 提取的参数声明 */
export interface DsParamSpec {
  name: string
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array'
  required: boolean
  /** 未传时的填充值；数字/布尔无 default 不可缺，字符串可选条件缺省走剪枝 */
  default?: unknown
  enum?: Array<string | number>
  minimum?: number
  maximum?: number
}

/** prepareSql 的最终产物：可直接交给驱动的语句（位置绑定或命名绑定） */
export interface DsPreparedQuery {
  /** 语句形态：query 读（投影/脱敏/限行返回）| write 写（仅 rows_affected，v13 决策 #5） */
  kind: 'query' | 'write'
  /** 已改写为方言占位符（mysql ? / pg $N / oracle :N / dm 原生 :name）的单条 SQL */
  sql: string
  /** 与占位符顺序一一对应的绑定值数组（mysql / pg / oracle 位置绑定；数组参数已展开） */
  params: unknown[]
  /** dm 命名绑定专用：execute(sql, namedParams) 的绑定对象（数组参数已展开为多键）；其余库为 undefined */
  namedParams?: Record<string, unknown>
  /** 本次因未传被剪掉条件枝的可选参数名（供日志；写语句恒空） */
  pruned: string[]
  /** 调用方多传、被静默丢弃的参数名（供日志） */
  dropped: string[]
}

type AstRecord = Record<string, unknown>

// ─────────────────────── 语句形态判定（v13） ───────────────────────

/**
 * 宽松形态判定（tools/list 注解翻转与链路分派共用；不发具体校验错误，
 * 严格校验走 assertReadOnlySql / assertWritableSql）。
 */
export function peekSqlKind(sqlText: string): 'query' | 'write' | null {
  const upper = (sqlText ?? '').trim().toUpperCase()
  if (upper === '')
    return null
  if (upper.startsWith('SELECT') || upper.startsWith('WITH'))
    return 'query'
  if (upper.startsWith('INSERT') || upper.startsWith('UPDATE'))
    return 'write'
  return null
}

// ─────────────────────── 只读白名单（文本级前置拦截） ───────────────────────

/**
 * 去掉单条 SQL 结尾的结束分号（允许尾部空白），返回规范化后的语句。
 * 只去掉最末尾一个：字符串/注释中间的分号不在此处理，真正的多语句由
 * assertReadOnlySql / assertWritableSql 去掉结尾分号后再检测残余分号来拦截。
 * 改写链路与校验链路共用，保证 oracle/dm 文本降级改写不带尾分号
 * （否则 validateSql 用 SELECT * FROM (...) __ds_probe 包裹时会语法错误）。
 */
export function stripTrailingSemicolon(sql: string): string {
  const trimmed = sql.trim()
  return trimmed.endsWith(';') ? trimmed.slice(0, -1).trimEnd() : trimmed
}

/**
 * 只读白名单校验：仅允许单条 SELECT / WITH...SELECT，拒绝分号多语句与写操作关键字。
 * 必须在 astify 之前执行——解析器本身不拒绝写语句。
 * 语句末尾单个结束分号是合法写法，放行；内部出现分号（真正多语句）仍拒绝。
 */
export function assertReadOnlySql(sql: string): void {
  const trimmed = stripTrailingSemicolon(sql)
  if (trimmed === '')
    throw new BadRequestException('查询语句为空')
  if (trimmed.includes(';'))
    throw new BadRequestException('仅支持单条查询语句，不允许分号多语句')
  const upper = trimmed.toUpperCase()
  if (!upper.startsWith('SELECT') && !upper.startsWith('WITH'))
    throw new BadRequestException('仅允许只读 SELECT 查询')
  for (const kw of WRITE_KEYWORDS) {
    if (new RegExp(`\\b${kw}\\b`).test(upper))
      throw new BadRequestException(`SQL 包含被禁止的写操作关键字：${kw}`)
  }
}

// ─────────────────────── 写白名单（v13 决策 #2/#3/#4/#8） ───────────────────────

/**
 * 写白名单校验：仅允许首关键字 INSERT / UPDATE 的单条语句（readwrite 数据源专用链路）。
 * - INSERT / UPDATE 是本语句主体语法（含 INSERT...ON DUPLICATE KEY UPDATE 变体），不作为危险词自拦；
 * - 其余七个写操作关键字（DELETE/DROP/ALTER/TRUNCATE/CREATE/GRANT/REVOKE）词边界拒绝——与
 *   读白名单同款全文扫描口径（字面量/注释中的关键词同样拒绝，不新增放行面）；
 * - 分号多语句拦截与读链路一致。
 * UPDATE 的 WHERE 强制不在本函数：mysql/pg 由树级校验把关，oracle/dm 由裸词判定把关（见下）。
 */
export function assertWritableSql(sql: string): void {
  const trimmed = stripTrailingSemicolon(sql)
  if (trimmed === '')
    throw new BadRequestException('语句为空')
  if (trimmed.includes(';'))
    throw new BadRequestException('仅支持单条语句，不允许分号多语句')
  const upper = trimmed.toUpperCase()
  if (!upper.startsWith('INSERT') && !upper.startsWith('UPDATE'))
    throw new BadRequestException('仅允许 INSERT / UPDATE 写语句')
  for (const kw of WRITE_KEYWORDS) {
    if (kw === 'INSERT' || kw === 'UPDATE')
      continue
    if (new RegExp(`\\b${kw}\\b`).test(upper))
      throw new BadRequestException(`SQL 包含被禁止的写操作关键字：${kw}`)
  }
}

/** mysql / pg：UPDATE 树级 WHERE 校验（ast.where != null）；astify 失败即抛语法错，顺带语法预检 */
function assertUpdateHasWhereAst(sqlText: string, dbType: string): void {
  const ast = astify(maskChineseIdentifiers(sqlText).sql, dbType)
  if (ast.where == null)
    throw new BadRequestException('UPDATE 语句必须带 WHERE 条件（防全表误伤）')
}

/** oracle / dm 文本链：裸 WHERE 整词存在即视为带条件（粒度粗，注释/字面量干扰接受，决策 #4 已知取舍） */
function textUpdateHasWhere(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText)
}

// ─────────────────────── 文本级参数收集（oracle 降级链路） ───────────────────────

/**
 * 文本级提取 SQL 中全部 :name 命名参数（跳过字符串字面量/注释/:: 转换，与改写状态机同一套边界）。
 * oracle 无 AST 方言，用这条降级链路；返回清单保持出现顺序（同名去重）。
 */
export function collectNamedParamsText(sql: string): string[] {
  const seen: string[] = []
  const n = sql.length
  let i = 0
  while (i < n) {
    const ch = sql[i]
    // 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i)
      i = j === -1 ? n : j + 1
      continue
    }
    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2)
      i = j === -1 ? n : j + 2
      continue
    }
    // 字符串字面量（含 '' 转义）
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
      i = Math.min(j + 1, n)
      continue
    }
    // :: 类型转换
    if (ch === ':' && sql[i + 1] === ':') {
      i += 2
      continue
    }
    // :name 命名参数
    if (ch === ':' && isIdentStart(sql[i + 1] ?? '')) {
      let j = i + 1
      while (j < n && isIdentChar(sql[j]))
        j++
      const name = sql.slice(i + 1, j)
      if (!seen.includes(name))
        seen.push(name)
      i = j
      continue
    }
    i++
  }
  return seen
}

// ─────────────────────────── 中文标识符脱敏（node-sql-parser 限制） ───────────────────────────

/**
 * node-sql-parser 的 MySQL/PostgreSQL 方言不接受非 ASCII 标识符，连反引号包裹的中文别名
 * （`AS `地市ID``）也解析失败；但数据库本身完全支持中文别名/列名。三层校验引入 AST 解析后，
 * 含中文别名的合法 SQL 会被 astify 误判为语法错误、保存不进去。
 *
 * 这里在 AST 解析前把「代码区」的中文标识符临时替换为 ASCII 占位符（__zhN），
 * 字符串字面量 / 注释内的中文原样跳过，SQL 关键字仍可被解析；sqlify 之后按映射还原。
 * 占位符是合法标识符，sqlify 可能给它加反引号，还原后得到 `地市ID` 这类合法 MySQL 写法。
 */
interface ZhMask {
  sql: string
  /** 把 sqlify 输出中的占位符还原为中文标识符 */
  restore: (out: string) => string
}

const isZh = (ch: string): boolean => /[\u3400-\u9FFF]/.test(ch)

/** 中文标识符字符：中文 / 字母 / 数字 / 下划线 / $（覆盖 MySQL 标识符常见字符集） */
function isZhIdentChar(ch: string): boolean {
  return isZh(ch) || isIdentChar(ch) || ch === '$'
}

function maskChineseIdentifiers(sql: string): ZhMask {
  // 占位符前缀必须在原 SQL 中不出现，否则 restore 的全局替换会误伤同形的字符串字面量/标识符
  let prefix = '__zhmask_'
  while (sql.includes(prefix))
    prefix += 'x'
  const map = new Map<string, string>()
  const n = sql.length
  let out = ''
  let i = 0

  const nextPlaceholder = (token: string): string => {
    const ph = `${prefix}${map.size}__`
    map.set(ph, token)
    return ph
  }

  while (i < n) {
    const c = sql[i]
    const next = sql[i + 1]

    // -- 行注释：整段原样保留
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i)
      const end = nl === -1 ? n : nl
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 块注释：整段原样保留
    if (c === '/' && next === '*') {
      const j = sql.indexOf('*/', i + 2)
      const end = j === -1 ? n : j + 2
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 单引号字符串（'' 自转义）：整段原样保留，内部中文不动
    if (c === '\'') {
      let j = i + 1
      while (j < n) {
        if (sql[j] === '\'') {
          if (sql[j + 1] === '\'') {
            j += 2
            continue
          }
          j++
          break
        }
        j++
      }
      out += sql.slice(i, j)
      i = j
      continue
    }
    // 反引号标识符：含中文则用占位符替换，映射值只存内部标识符文本（不含反引号），
    // 避免 sqlify 再包一层反引号后双重包裹；其余反引号内容原样保留
    if (c === '`') {
      let j = i + 1
      let hasZh = false
      while (j < n) {
        if (sql[j] === '`') {
          if (sql[j + 1] === '`') {
            j += 2
            continue
          }
          j++
          break
        }
        if (isZh(sql[j]))
          hasZh = true
        j++
      }
      const raw = sql.slice(i, j)
      // 取内部文本：去掉首尾反引号，`` 自转义还原为单个 `
      const inner = raw.slice(1, raw.endsWith('`') ? -1 : undefined).replace(/``/g, '`')
      out += hasZh ? nextPlaceholder(inner) : raw
      i = j
      continue
    }
    // 裸中文标识符：中文起头，连续标识符字符为一个 token
    if (isZh(c)) {
      let j = i + 1
      while (j < n && isZhIdentChar(sql[j]))
        j++
      out += nextPlaceholder(sql.slice(i, j))
      i = j
      continue
    }
    out += c
    i++
  }

  const placeholderRe = new RegExp(`${prefix}\\d+__`, 'g')
  return {
    sql: out,
    // 只还原确实由本次脱敏生成的占位符；未在 map 中的同形文本保持原样
    restore: (result: string) => result.replace(placeholderRe, match => map.get(match) ?? match),
  }
}

// ─────────────────────────── AST 工具函数 ───────────────────────────

function parserDatabase(dbType: string): string {
  const mapped = PARSER_DB[(dbType ?? '').toLowerCase()]
  if (!mapped)
    throw new BadRequestException(`暂不支持 ${dbType} 类型的 SQL 解析改写`)
  return mapped
}

function astify(sql: string, dbType: string): AstRecord {
  try {
    return parser.astify(sql, { database: parserDatabase(dbType) }) as unknown as AstRecord
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new BadRequestException(`查询语句解析失败，请检查 SQL 语法：${message.slice(0, 200)}`)
  }
}

function sqlify(ast: AstRecord, dbType: string): string {
  return parser.sqlify(ast as never, { database: parserDatabase(dbType) }) as string
}

/** 递归收集 AST 中全部命名参数（type: 'param'） */
export function collectParamNames(root: unknown, bag: Set<string> = new Set()): Set<string> {
  if (root === null || root === undefined)
    return bag
  if (Array.isArray(root)) {
    for (const item of root)
      collectParamNames(item, bag)
    return bag
  }
  if (typeof root !== 'object')
    return bag
  const rec = root as AstRecord
  if (rec.type === 'param' && typeof rec.value === 'string') {
    bag.add(rec.value)
    return bag
  }
  for (const value of Object.values(rec))
    collectParamNames(value, bag)
  return bag
}

function getWhere(ast: AstRecord): unknown {
  return ast.where ?? null
}

function isBinaryExpr(node: unknown): { operator: string, left: unknown, right: unknown } | null {
  if (node === null || typeof node !== 'object')
    return null
  const rec = node as AstRecord
  if (rec.type === 'binary_expr' && typeof rec.operator === 'string')
    return { operator: rec.operator, left: rec.left, right: rec.right }
  return null
}

/**
 * WHERE 树剪枝：删除引用了 pruneNames 参数的条件枝。
 * AND/OR 均按「未传 = 该条件不参与过滤」语义递归；单枝删除则提升另一枝，全删则整树置空。
 */
function pruneNode(node: unknown, pruneNames: Set<string>): unknown {
  const binary = isBinaryExpr(node)
  if (binary && (binary.operator === 'AND' || binary.operator === 'OR')) {
    const left = pruneNode(binary.left, pruneNames)
    const right = pruneNode(binary.right, pruneNames)
    if (left === null && right === null)
      return null
    if (left === null)
      return right
    if (right === null)
      return left
    return { ...(node as AstRecord), left, right }
  }
  const inner = collectParamNames(node)
  for (const name of inner) {
    if (pruneNames.has(name))
      return null
  }
  return node
}

// ─────────────────────── input_schema 解析与校验 ───────────────────────

/** input_schema（标准 JSON Schema 子集）→ 参数声明表；schema 缺失/非法时按无参处理 */
export function parseParamSchema(inputSchema: unknown): Map<string, DsParamSpec> {
  const specs = new Map<string, DsParamSpec>()
  if (inputSchema === null || inputSchema === undefined)
    return specs
  if (typeof inputSchema !== 'object')
    return specs
  const properties = (inputSchema as AstRecord).properties
  if (properties === null || typeof properties !== 'object')
    return specs
  const requiredRaw = (inputSchema as AstRecord).required
  const requiredSet = new Set(
    Array.isArray(requiredRaw) ? requiredRaw.filter((x): x is string => typeof x === 'string') : [],
  )
  for (const [name, raw] of Object.entries(properties as AstRecord)) {
    if (raw === null || typeof raw !== 'object')
      continue
    const rec = raw as AstRecord
    const type = typeof rec.type === 'string' ? rec.type as DsParamSpec['type'] : undefined
    const defaultValue = 'default' in rec ? rec.default : undefined
    const enumRaw = Array.isArray(rec.enum)
      ? rec.enum.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
      : undefined
    const minRaw = typeof rec.minimum === 'number' ? rec.minimum : typeof rec.min === 'number' ? rec.min : undefined
    const maxRaw = typeof rec.maximum === 'number' ? rec.maximum : typeof rec.max === 'number' ? rec.max : undefined
    specs.set(name, {
      name,
      type,
      required: requiredSet.has(name),
      default: defaultValue,
      enum: enumRaw,
      minimum: minRaw,
      maximum: maxRaw,
    })
  }
  return specs
}

/** 单值类型校验（三层校验之「类型不符」）：按 input_schema.type 手写判断，不引 ajv */
function assertValueAllowed(spec: DsParamSpec, name: string, value: unknown): void {
  const t = spec.type
  if (t === 'string' && typeof value !== 'string')
    throw new BadRequestException(`参数 ${name} 类型错误：期望字符串，实际 ${jsonTypeName(value)}`)
  if (t === 'number' && (typeof value !== 'number' || !Number.isFinite(value)))
    throw new BadRequestException(`参数 ${name} 类型错误：期望数字，实际 ${jsonTypeName(value)}`)
  if (t === 'integer' && !Number.isInteger(value))
    throw new BadRequestException(`参数 ${name} 类型错误：期望整数，实际 ${jsonTypeName(value)}`)
  if (t === 'boolean' && typeof value !== 'boolean')
    throw new BadRequestException(`参数 ${name} 类型错误：期望布尔值，实际 ${jsonTypeName(value)}`)
  if (t === 'array' && !Array.isArray(value))
    throw new BadRequestException(`参数 ${name} 类型错误：期望数组，实际 ${jsonTypeName(value)}`)
  if (typeof value === 'number') {
    if (spec.minimum !== undefined && value < spec.minimum)
      throw new BadRequestException(`参数 ${name} 超出下限：${value} < ${spec.minimum}`)
    if (spec.maximum !== undefined && value > spec.maximum)
      throw new BadRequestException(`参数 ${name} 超出上限：${value} > ${spec.maximum}`)
  }
  if (spec.enum !== undefined && !spec.enum.includes(value as string | number))
    throw new BadRequestException(`参数 ${name} 的取值不在允许范围：${spec.enum.join(' / ')}`)
}

function jsonTypeName(value: unknown): string {
  if (value === null)
    return 'null'
  if (Array.isArray(value))
    return 'array'
  return typeof value
}

/**
 * 三层校验 + default 填充（决策 v9 判定链）。
 *
 * sqlParamNames：SQL 中实际出现的全部占位符名。
 * 返回 values（要绑定的参数值）与 pruneNames（未传、无 default、非 required → 剪枝候选）。
 */
export function validateArgs(
  specs: Map<string, DsParamSpec>,
  sqlParamNames: Iterable<string>,
  args: Record<string, unknown>,
): { values: Map<string, unknown>, pruneNames: Set<string>, dropped: string[] } {
  const sqlNames = new Set(sqlParamNames)
  const values = new Map<string, unknown>()
  const pruneNames = new Set<string>()

  // 1. SQL 占位符 ↔ schema 双向对齐：未声明占位符报错（配置缺陷暴露）
  for (const name of sqlNames) {
    const spec = specs.get(name)
    if (!spec)
      throw new BadRequestException(`参数 ${name} 未在能力配置中声明，请重新保存能力生成 input_schema`)
    if (name in args) {
      assertValueAllowed(spec, name, args[name])
      values.set(name, args[name])
    }
    else if (spec.default !== undefined) {
      assertValueAllowed(spec, name, spec.default)
      values.set(name, spec.default)
    }
    else if (spec.required) {
      throw new BadRequestException(`缺少必传参数：${name}`)
    }
    else {
      pruneNames.add(name)
    }
  }

  // 2. 多余参数（模型幻觉）：静默丢弃，由调用方记 warn 日志
  const dropped: string[] = []
  for (const key of Object.keys(args)) {
    if (!sqlNames.has(key))
      dropped.push(key)
  }

  return { values, pruneNames, dropped }
}

// ─────────────────────── 方言占位符改写（文本级状态机） ───────────────────────

function isIdentStart(ch: string): boolean {
  return ch === '_' || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
}

function isIdentChar(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

/**
 * 把带 :name 占位符的 SQL 改写为方言占位符并产出位置参数数组（mysql / pg / oracle）。
 * 状态机跳过字符串字面量（'' 转义）、-- 行注释、块注释、:: 类型转换，只处理裸 :name。
 * 数组值自动展开为多占位符（IN 场景）；空数组绑 (NULL)。
 * oracle 分支（决策 v11 遗留缺陷修复，v12）：产 `:N` 位置序列而非 `$N`——oracledb
 * 不认 `$N` 形态（会当标识符报 ORA-00904），Oracle SQL 占位符本位就是 `:N`。
 */
export function rewriteDialectPlaceholders(
  sql: string,
  dbType: string,
  values: Map<string, unknown>,
): { sql: string, params: unknown[] } {
  const t = dbType.toLowerCase()
  const isMysql = t === 'mysql'
  const isOracle = t === 'oracle'
  const params: unknown[] = []
  const placeholder = (): string => {
    params.push(undefined as unknown) // 先占位，下面覆盖（保证序号与数组下标同步）
    const idx = params.length
    params[idx - 1] = null
    if (isMysql)
      return '?'
    if (isOracle)
      return `:${idx}`
    return `$${idx}`
  }
  const pushValue = (value: unknown): string => {
    params.push(value)
    if (isMysql)
      return '?'
    if (isOracle)
      return `:${params.length}`
    return `$${params.length}`
  }

  const n = sql.length
  let out = ''
  let i = 0
  while (i < n) {
    const ch = sql[i]
    // 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i)
      const end = j === -1 ? n : j + 1
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2)
      const end = j === -1 ? n : j + 2
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 字符串字面量（含 '' 转义）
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
      const end = Math.min(j + 1, n)
      out += sql.slice(i, end)
      i = end
      continue
    }
    // :: 类型转换（pg）
    if (ch === ':' && sql[i + 1] === ':') {
      out += '::'
      i += 2
      continue
    }
    // :name 命名参数
    if (ch === ':' && isIdentStart(sql[i + 1] ?? '')) {
      let j = i + 1
      while (j < n && isIdentChar(sql[j]))
        j++
      const name = sql.slice(i + 1, j)
      const value = values.get(name)
      if (value === undefined)
        throw new BadRequestException(`参数 :${name} 未绑定值（未传且未剪枝），请检查能力配置`)
      if (Array.isArray(value)) {
        // 作者通常写 IN (:ids)，紧邻左括号已存在——避免双重括号（IN ((1,2)) 在 pg 是行值比较会报错）
        const lastNonSpace = (() => {
          for (let k = out.length - 1; k >= 0; k--) {
            if (!/\s/.test(out[k]))
              return out[k]
          }
          return ''
        })()
        const wrapped = lastNonSpace === '('
        if (value.length === 0) {
          // 空数组：IN (NULL)，命中不了任何行，语义安全
          out += wrapped ? pushValue(null) : `(${pushValue(null)})`
        }
        else {
          const parts = value.map(v => pushValue(v))
          out += wrapped ? parts.join(', ') : `(${parts.join(', ')})`
        }
      }
      else {
        out += pushValue(value)
      }
      i = j
      continue
    }
    out += ch
    i++
  }
  return { sql: out, params }
}

// ─────────────────────── dm 命名绑定改写（决策 v12） ───────────────────────

/**
 * dm（达梦）专用：保留 `:name` 走 dmdb 原生命名绑定（execute(sql, { name: value } 对象)）。
 * 产改为：SQL 中非数组参数 `:name` 原样保留；数组参数展开为 `:name_1 :name_2 ...`（后缀 _N），
 * 空数组绑单占位符 `:name_1 = null`（语义等价 IN (NULL)，命中不了任何行）。
 * 命名绑定天然免疫同参数多次引用（按名取值，与出现次数无关）。
 * 状态机与 rewriteDialectPlaceholders 同款边界（字符串/注释/:: 跳过），仅产出形态不同。
 * 注意：dmdb 待 DM 实库补验占位符形态假设（与 oracledb 同构 `:name`）；空数组语义待实测确认。
 */
export function rewriteNamedPlaceholders(
  sql: string,
  values: Map<string, unknown>,
): { sql: string, namedParams: Record<string, unknown> } {
  const namedParams: Record<string, unknown> = {}
  let seq = 0
  const genName = (base: string): string => {
    seq += 1
    const generated = `p_${seq}`
    namedParams[generated] = null // 先占位防重复，稍后覆盖
    return generated
  }

  const n = sql.length
  let out = ''
  let i = 0
  while (i < n) {
    const ch = sql[i]
    // 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i)
      const end = j === -1 ? n : j + 1
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2)
      const end = j === -1 ? n : j + 2
      out += sql.slice(i, end)
      i = end
      continue
    }
    // 字符串字面量（含 '' 转义）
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
      const end = Math.min(j + 1, n)
      out += sql.slice(i, end)
      i = end
      continue
    }
    // :: 类型转换（dm 语法亦支持 ::？未验证，安全跳过——不把 ::xxx 当参数）
    if (ch === ':' && sql[i + 1] === ':') {
      out += '::'
      i += 2
      continue
    }
    // :name 命名参数
    if (ch === ':' && isIdentStart(sql[i + 1] ?? '')) {
      let j = i + 1
      while (j < n && isIdentChar(sql[j]))
        j++
      const name = sql.slice(i + 1, j)
      const value = values.get(name)
      if (value === undefined)
        throw new BadRequestException(`参数 :${name} 未绑定值（未传且未剪枝），请检查能力配置`)
      if (Array.isArray(value)) {
        // 数组参数：IN (:ids) → IN (:p_7, :p_8...)；紧邻 ( 时不再包一层
        const lastNonSpace = (() => {
          for (let k = out.length - 1; k >= 0; k--) {
            if (!/\s/.test(out[k]))
              return out[k]
          }
          return ''
        })()
        const wrapped = lastNonSpace === '('
        if (value.length === 0) {
          // 空数组：IN (:p_9) 单占位符绑 null
          const ph = genName(`${name}_1`)
          namedParams[ph] = null
          out += wrapped ? `:${ph}` : `(:${ph})`
        }
        else {
          const parts = value.map((v, idx) => {
            const ph = genName(`${name}_${idx + 1}`)
            namedParams[ph] = v
            return `:${ph}`
          })
          out += wrapped ? parts.join(', ') : `(${parts.join(', ')})`
        }
      }
      else {
        // 非数组：:name 原样保留，绑定对象按名注入
        out += `:${name}`
        namedParams[name] = value
      }
      i = j
      continue
    }
    out += ch
    i++
  }
  return { sql: out, namedParams }
}

/**
 * 写语句预处理（v13，四库统一）：写白名单 → UPDATE WHERE 强制 → 文本收参 → 校验填充（禁剪枝）→ 占位符改写。
 * 不走 astify→sqlify 全程重写；AST 仅承担 mysql/pg UPDATE 的树级校验与语法预检。
 * 写语句的可选参数未传时必须报错（无 default）：VALUES(:a) / SET a=:a 剪掉即语法错或误伤面。
 */
function prepareWriteStatement(
  sqlText: string,
  inputSchema: unknown,
  dbType: string,
  args: Record<string, unknown>,
): DsPreparedQuery {
  assertWritableSql(sqlText)
  if (!isSupportedDbType(dbType))
    throw new BadRequestException(`暂不支持 ${dbType} 类型的数据源执行`)

  const isUpdate = sqlText.trim().toUpperCase().startsWith('UPDATE')
  if (isAstDbType(dbType)) {
    // mysql / pg：树级校验 + astify 语法预检（失败即报错）
    if (isUpdate)
      assertUpdateHasWhereAst(sqlText, dbType)
  }
  else {
    // oracle / dm：裸 WHERE 整词判定（粗粒度已知取舍）
    if (isUpdate && !textUpdateHasWhere(sqlText))
      throw new BadRequestException('UPDATE 语句必须带 WHERE 条件（防全表误伤）')
  }

  const sqlParamNames = collectNamedParamsText(sqlText)
  const specs = parseParamSchema(inputSchema)
  const { values, pruneNames, dropped } = validateArgs(specs, sqlParamNames, args)
  if (pruneNames.size > 0) {
    throw new BadRequestException(
      `写语句不支持可选参数缺省：参数 ${[...pruneNames].join(', ')} 未传，请传值或在能力配置中设置默认值`,
    )
  }

  if (dbType.toLowerCase() === 'dm') {
    const { sql, namedParams } = rewriteNamedPlaceholders(sqlText, values)
    return { kind: 'write', sql, params: [], namedParams, pruned: [], dropped }
  }
  const { sql, params } = rewriteDialectPlaceholders(sqlText, dbType, values)
  return { kind: 'write', sql, params, pruned: [], dropped }
}

/**
 * SQL 预处理编排：形态分派（v13）→ 读链路现状不变；写链路见 prepareWriteStatement。
 * 执行器运行时与管理接口保存预检共用此实现，避免两处逻辑漂移。
 */
export function prepareSql(
  sqlText: string,
  inputSchema: unknown,
  dbType: string,
  args: Record<string, unknown>,
  mode: 'readonly' | 'readwrite' = 'readonly',
): DsPreparedQuery {
  // 统一去掉结尾分号：单条语句的合法结束符，避免 astify / 文本改写 / validateSql 包裹时残留
  const normalizedSql = stripTrailingSemicolon(sqlText)
  if (mode === 'readwrite' && peekSqlKind(normalizedSql) === 'write') {
    return prepareWriteStatement(normalizedSql, inputSchema, dbType, args)
  }
  assertReadOnlySql(normalizedSql)
  if (!isSupportedDbType(dbType))
    throw new BadRequestException(`暂不支持 ${dbType} 类型的数据源查询`)

  if (!isAstDbType(dbType)) {
    // oracle / dm 文本降级链路（决策 v12：同链收参，改写分道）
    const sqlParamNames = collectNamedParamsText(normalizedSql)
    const specs = parseParamSchema(inputSchema)
    const { values, pruneNames, dropped } = validateArgs(specs, sqlParamNames, args)
    if (pruneNames.size > 0) {
      throw new BadRequestException(
        `${dbType} 数据源不支持可选参数剪枝（无 SQL 解析方言）：参数 ${[...pruneNames].join(', ')} 未传，请在能力配置中为它设置默认值或改为必传`,
      )
    }
    if (dbType.toLowerCase() === 'dm') {
      // dm：产命名绑定对象（决策 v12；待 DM 实库补验 :name 形态与空数组语义）
      const { sql, namedParams } = rewriteNamedPlaceholders(normalizedSql, values)
      return { kind: 'query', sql, params: [], namedParams, pruned: [], dropped }
    }
    const { sql, params } = rewriteDialectPlaceholders(normalizedSql, dbType, values)
    return { kind: 'query', sql, params, pruned: [], dropped }
  }

  // mysql / postgres 完整 AST 链路：中文标识符先脱敏为 ASCII 占位符，绕过 node-sql-parser 限制
  const mask = maskChineseIdentifiers(normalizedSql)
  const ast = astify(mask.sql, dbType)

  const allParams = collectParamNames(ast)
  const whereParams = collectParamNames(getWhere(ast))
  const nonWhereParams = new Set([...allParams].filter(name => !whereParams.has(name)))

  const specs = parseParamSchema(inputSchema)
  const { values, pruneNames, dropped } = validateArgs(specs, allParams, args)

  // 剪枝候选必须只出现在顶层 WHERE 树中（LIMIT/CTE/子查询等位置不可剪）
  for (const name of pruneNames) {
    if (nonWhereParams.has(name))
      throw new BadRequestException(`可选参数 ${name} 未传，但它出现在不支持条件剪枝的位置（如 LIMIT、CTE、子查询），请设置默认值或改为必传`)
  }

  if (pruneNames.size > 0 && ast.where != null) {
    const prunedWhere = pruneNode(ast.where, pruneNames)
    ast.where = prunedWhere === null ? null : (prunedWhere as unknown)
  }

  const dialectSql = sqlify(ast, dbType)
  const { sql: rewrittenSql, params } = rewriteDialectPlaceholders(dialectSql, dbType, values)
  // 改写只处理 :name 占位符，不碰标识符文本；改写后还原中文别名（sqlify 已给占位符加反引号）
  const sql = mask.restore(rewrittenSql)

  return { kind: 'query', sql, params, pruned: [...pruneNames], dropped }
}

/**
 * 保存时提取参数骨架（管理接口用）：解析并返回 SQL 中出现的参数名清单，
 * 同时完成白名单与语法预检（astify 失败即抛错；oracle 走文本收集，无语法预检）。
 * v13：readwrite 数据源下首关键字 INSERT/UPDATE 的写语句走写白名单（保存期即拦截
 * 无 WHERE 的 UPDATE、危险关键词与语法错——通过 extractSqlParams 与 prepareSql 的同一套分派保证）。
 */
export function extractSqlParams(
  sqlText: string,
  dbType: string,
  mode: 'readonly' | 'readwrite' = 'readonly',
): string[] {
  const normalizedSql = stripTrailingSemicolon(sqlText)
  if (mode === 'readwrite' && peekSqlKind(normalizedSql) === 'write') {
    assertWritableSql(normalizedSql)
    if (!isSupportedDbType(dbType))
      throw new BadRequestException(`暂不支持 ${dbType} 类型的数据源执行`)
    const isUpdate = normalizedSql.trim().toUpperCase().startsWith('UPDATE')
    if (isAstDbType(dbType)) {
      if (isUpdate)
        assertUpdateHasWhereAst(normalizedSql, dbType) // 语法预检 + 树级校验前移到保存期
    }
    else {
      if (isUpdate && !textUpdateHasWhere(normalizedSql))
        throw new BadRequestException('UPDATE 语句必须带 WHERE 条件（防全表误伤）')
    }
    return collectNamedParamsText(normalizedSql)
  }
  assertReadOnlySql(normalizedSql)
  if (!isSupportedDbType(dbType))
    throw new BadRequestException(`暂不支持 ${dbType} 类型的数据源查询`)
  if (!isAstDbType(dbType))
    return collectNamedParamsText(normalizedSql)
  // 中文标识符脱敏后再 astify（占位符不影响 :name 参数名收集）
  const ast = astify(maskChineseIdentifiers(normalizedSql).sql, dbType)
  return [...collectParamNames(ast)]
}
