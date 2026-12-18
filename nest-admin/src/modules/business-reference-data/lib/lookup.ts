import { toHalfWidth } from './workbook'

/**
 * 数据源查询匹配的纯函数层。
 *
 * 这里只做「归一化 + 列定位 + 行命中判定」，不碰数据库，
 * 数据库里用 sqlNormalizeExpression 生成同口径表达式做粗筛，
 * 真正的命中判定仍回到这里执行一遍，避免 SQL 与 JS 语义漂移。
 *
 * 口径：由调用方（技能提示词 / 模型）直接指定「源 + 列 + 值」，
 * 多列之间是 AND；不维护额外的查询契约表。
 */

export type LookupNormalize = 'text' | 'digits' | 'int' | 'spec'

/**
 * 匹配方式：
 * - exact（默认）：归一化后相等；
 * - contains：单元格值包含匹配值（如「盐酸二甲双胍缓释片(Ⅲ)」包含「盐酸二甲双胍缓释片」）；
 * - contained_in：单元格值被匹配值包含（如「阿莫西林」包含于「阿莫西林胶囊」）。
 */
export type LookupMatchMode = 'exact' | 'contains' | 'contained_in'

/** 一次查询里的单个匹配条件（来自调用方入参） */
export interface LookupMatchInput {
  /** 表头名（支持 labelKey / 别名），与 columnId 二选一 */
  column?: string
  /** business_reference_data_column.id，最稳定的定位方式 */
  columnId?: string
  value: unknown
  normalize?: LookupNormalize
  /** 匹配方式，默认 exact；未知值按 exact 处理 */
  match?: LookupMatchMode
}

/** 列定位所需的最小字段集 */
export interface LookupColumnRef {
  id: string
  label: string
  labelKey?: string
  aliases?: string[]
}

export interface LookupColumnSelector {
  columnId?: string
  column?: string
}

export type LookupColumnLookup<T extends LookupColumnRef = LookupColumnRef> =
  | { status: 'resolved', column: T }
  | { status: 'ambiguous', columns: T[] }
  | { status: 'not_found' }

/** 已归一化的匹配条件（行命中判定与 SQL 粗筛共用）；match 缺省视为 exact */
export interface LookupMatchCondition {
  cellKey: string
  mode: LookupNormalize
  value: string
  match?: LookupMatchMode
}

export const LOOKUP_MAX_REQUESTS = 20
export const LOOKUP_MAX_MATCHES = 5
export const LOOKUP_MAX_CANDIDATES = 5
export const LOOKUP_CONCURRENCY = 4

/** 整表读行：默认页大小、单页上限、过滤条件上限、投影列上限 */
export const ROWS_DEFAULT_LIMIT = 1000
export const ROWS_MAX_LIMIT = 5000
export const ROWS_MAX_FILTERS = 5
export const ROWS_MAX_COLUMNS = 60

export function toNormalizeMode(raw: unknown): LookupNormalize {
  return raw === 'digits' || raw === 'int' || raw === 'spec' ? raw : 'text'
}

/** 未知/缺省的 match 一律按 exact，保证老调用方行为不变 */
export function toMatchMode(raw: unknown): LookupMatchMode {
  return raw === 'contains' || raw === 'contained_in' ? raw : 'exact'
}

/**
 * 归一化：与导入时 labelKey / normalizeKey 的「全角转半角 + 去空白 + 大写」口径一致，
 * digits / spec 在此之上再收紧，保证「国药准字 H0001」能匹配「国药准字h0001」。
 * int 用于跨表数字编码：只留数字再去前导零（`0206` 与 `206` 互通），至少保留一位。
 */
export function normalizeLookupValue(raw: unknown, mode: LookupNormalize = 'text'): string {
  const text = toHalfWidth(String(raw ?? '').normalize('NFKC'))
  if (mode === 'digits')
    return text.replace(/\D+/g, '')
  if (mode === 'int')
    return text.replace(/\D+/g, '').replace(/^0+(?=\d)/, '')
  if (mode === 'spec')
    return text.replace(/\s+/g, '').toLowerCase().replace(/[×x*]/g, '*')
  return text.replace(/\s+/g, '').toUpperCase()
}

/**
 * SQL 侧同口径粗筛表达式。
 *
 * `ref` 是已经参数化好的列引用（如 `r.cells ->> :c0`），这里不拼接任何用户输入。
 * 粗筛只负责把候选行压到很少，命中判定仍由 rowMatchesAll 在 JS 里复核。
 */
export function sqlNormalizeExpression(ref: string, mode: LookupNormalize = 'text'): string {
  const squashed = `regexp_replace(normalize(${ref}, NFKC), '[[:space:]]+', '', 'g')`
  if (mode === 'digits')
    return `regexp_replace(${squashed}, '[^0-9]', '', 'g')`
  if (mode === 'int') {
    const digits = `regexp_replace(${squashed}, '[^0-9]', '', 'g')`
    // 与 JS 的 /^0+(?=\d)/ 同口径；Postgres 正则不支持前瞻，用 CASE + ltrim 表达
    return `CASE WHEN ${digits} = '' THEN '' `
      + `WHEN regexp_replace(${digits}, '0', '', 'g') = '' THEN '0' `
      + `ELSE ltrim(${digits}, '0') END`
  }
  if (mode === 'spec')
    return `translate(lower(${squashed}), '×x', '**')`
  return `upper(${squashed})`
}

/**
 * 含包含匹配的列在 SQL 里的判定表达式。
 *
 * 用 `strpos` 而不是 `LIKE`：单元格内容可能自带 `%`/`_`，LIKE 会当通配符。
 * - contains：单元格包含匹配值；
 * - contained_in：单元格被匹配值包含。
 * 空单元格必须显式排除（Postgres 里 `strpos(x, '') = 1`，否则空串会被任何值包含）。
 */
export function sqlMatchClause(normalizedExpr: string, match: LookupMatchMode, param: string): string {
  if (match === 'contains')
    return `(${normalizedExpr} <> '' AND strpos(${normalizedExpr}, ${param}) > 0)`
  if (match === 'contained_in')
    return `(${normalizedExpr} <> '' AND strpos(${param}, ${normalizedExpr}) > 0)`
  return `${normalizedExpr} = ${param}`
}

/** 包含匹配按归一化值长度降序排：越长的列值越具体，保证最长命中进入前 5 候选 */
export function sqlSortLengthExpression(ref: string, mode: LookupNormalize): string {
  return `length(${sqlNormalizeExpression(ref, mode)})`
}

function dedupeById<T extends LookupColumnRef>(columns: readonly T[]): T[] {
  const seen = new Set<string>()
  return columns.filter((column) => {
    if (seen.has(column.id))
      return false
    seen.add(column.id)
    return true
  })
}

/**
 * 在给定列集合里定位一列。
 *
 * 优先级：columnId → 表头完全相等 → labelKey 归一化相等 → 别名命中。
 * 同一优先级命中多列时返回 ambiguous，由调用方要求改用 columnId。
 * 调用方传入的列集合应已过滤为「有效且当前表存在」。
 */
export function findColumn<T extends LookupColumnRef>(
  columns: readonly T[],
  selector: LookupColumnSelector,
): LookupColumnLookup<T> {
  const columnId = String(selector.columnId ?? '').trim()
  if (columnId) {
    const hits = dedupeById(columns.filter(column => column.id === columnId))
    if (hits.length === 1)
      return { status: 'resolved', column: hits[0] }
    if (hits.length > 1)
      return { status: 'ambiguous', columns: hits }
    return { status: 'not_found' }
  }

  const raw = String(selector.column ?? '').trim()
  if (!raw)
    return { status: 'not_found' }
  const key = normalizeLookupValue(raw)

  const pick = (hits: T[]): LookupColumnLookup<T> => {
    const unique = dedupeById(hits)
    if (unique.length === 1)
      return { status: 'resolved', column: unique[0] }
    if (unique.length > 1)
      return { status: 'ambiguous', columns: unique }
    return { status: 'not_found' }
  }

  const exact = columns.filter(column => column.label === raw)
  if (exact.length)
    return pick(exact)

  const byKey = columns.filter(column =>
    (column.labelKey ? normalizeLookupValue(column.labelKey) : normalizeLookupValue(column.label)) === key,
  )
  if (byKey.length)
    return pick(byKey)

  return pick(columns.filter(column =>
    (column.aliases ?? []).some(alias => alias === raw || normalizeLookupValue(alias) === key),
  ))
}

/** 行是否同时命中全部条件（AND 语义，SQL 粗筛后的复核） */
export function rowMatchesAll(
  cells: Record<string, string> | null | undefined,
  conditions: readonly LookupMatchCondition[],
): boolean {
  if (!conditions.length)
    return false
  return conditions.every((condition) => {
    const cell = normalizeLookupValue(cells?.[condition.cellKey], condition.mode)
    // 空单元格不参与包含匹配（空串会被任何值包含）
    if (condition.match === 'contains')
      return cell !== '' && cell.includes(condition.value)
    if (condition.match === 'contained_in')
      return cell !== '' && condition.value.includes(cell)
    return cell === condition.value
  })
}

/** 页大小收敛：缺省/非法走默认值，超上限按上限截断 */
export function clampRowLimit(raw: unknown): number {
  const value = Math.floor(Number(raw))
  if (!Number.isFinite(value) || value <= 0)
    return ROWS_DEFAULT_LIMIT
  return Math.min(ROWS_MAX_LIMIT, value)
}

export type RowColumnsResolution =
  | { status: 'resolved', columns: LookupColumnRef[] }
  | { status: 'error', message: string }

/**
 * 整表读行时的投影列：不传则取全部可用列，传了按表头/别名逐个定位并保序去重。
 * 任一选择器定位失败（不存在/多列）整体报错，避免静默少列。
 */
export function resolveRowColumns(
  usable: readonly LookupColumnRef[],
  selectors?: readonly string[],
): RowColumnsResolution {
  if (!selectors || !selectors.length)
    return { status: 'resolved', columns: [...usable] }
  if (selectors.length > ROWS_MAX_COLUMNS)
    return { status: 'error', message: `columns 一次最多 ${ROWS_MAX_COLUMNS} 列` }

  const columns: LookupColumnRef[] = []
  const seen = new Set<string>()
  const problems: string[] = []

  for (const raw of selectors) {
    const selector = String(raw ?? '').trim()
    if (!selector)
      continue
    const found = findColumn(usable, { column: selector })
    if (found.status === 'ambiguous') {
      problems.push(`列「${selector}」匹配到多列，请改用 columnId 或省略 columns`)
      continue
    }
    if (found.status === 'not_found') {
      problems.push(`列「${selector}」不存在或不是有效列`)
      continue
    }
    if (!seen.has(found.column.id)) {
      seen.add(found.column.id)
      columns.push(found.column)
    }
  }

  if (problems.length)
    return { status: 'error', message: `columns 不可用：${problems.join('；')}` }
  if (!columns.length)
    return { status: 'error', message: 'columns 至少要包含一个有效列' }
  return { status: 'resolved', columns }
}

/** 有并发上限的 map，保持输入顺序；用于一次批量查询里限制同时打库的数量 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  if (!items.length)
    return results

  let cursor = 0
  const runnerCount = Math.max(1, Math.min(limit, items.length))
  const runners = Array.from({ length: runnerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}
