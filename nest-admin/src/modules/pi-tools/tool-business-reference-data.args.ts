import type { LookupMatchInput, LookupMatchMode, LookupNormalize } from '~/modules/business-reference-data/lib/lookup'

/** 入参解析结果：error 只描述原因，前缀由调用方补 */
export type ParsedArgs<T> = { status: 'ok', value: T } | { status: 'error', message: string }

export interface McpSchemaQuery {
  sourceId?: string
  keyword?: string
  columnLabel?: string
  tags?: string[]
  limit?: number
}

export interface McpLookupRequest {
  source?: string
  sourceId?: string
  matches: LookupMatchInput[]
}

export interface McpRowsQuery {
  source?: string
  sourceId?: string
  columns?: string[]
  filters?: LookupMatchInput[]
  limit?: number
  offset?: number
}

/** 可选字符串参数：缺省返回 undefined，类型或长度非法返回 null */
function readOptionalText(args: Record<string, unknown>, key: string, max: number): string | null | undefined {
  const value = args[key]
  if (value === undefined || value === null)
    return undefined
  if (typeof value !== 'string')
    return null
  const text = value.trim()
  if (text.length > max)
    return null
  return text || undefined
}

/** 解析匹配/过滤条件数组；error 只描述原因，前缀由调用方补 */
export function parseMatchConditions(
  raw: unknown,
  size: number,
): { matches?: LookupMatchInput[], error?: string } {
  if (!Array.isArray(raw) || !raw.length || raw.length > size)
    return { error: `must be an array (1..${size})` }

  const matches: LookupMatchInput[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      return { error: 'each item must be an object' }
    const match = entry as Record<string, unknown>

    const column = readOptionalText(match, 'column', 120)
    const columnId = readOptionalText(match, 'columnId', 64)
    if (column === null || columnId === null)
      return { error: 'column/columnId must be strings within length limits' }
    if (!column && !columnId)
      return { error: 'each item requires column or columnId' }

    if (match.value === undefined || match.value === null || typeof match.value === 'object')
      return { error: 'value must be a scalar' }

    let normalize: LookupNormalize | undefined
    if (match.normalize !== undefined) {
      if (match.normalize !== 'text' && match.normalize !== 'digits' && match.normalize !== 'int' && match.normalize !== 'spec')
        return { error: 'normalize must be text|digits|int|spec' }
      normalize = match.normalize
    }

    let mode: LookupMatchMode | undefined
    if (match.match !== undefined) {
      if (match.match !== 'exact' && match.match !== 'contains' && match.match !== 'contained_in')
        return { error: 'match must be exact|contains|contained_in' }
      mode = match.match
    }

    matches.push({ column, columnId, value: String(match.value), normalize, match: mode })
  }
  return { matches }
}

/** business_reference_data_schema 入参 */
export function parseSchemaArgs(args: Record<string, unknown>): ParsedArgs<McpSchemaQuery> {
  const sourceId = readOptionalText(args, 'sourceId', 64)
  const keyword = readOptionalText(args, 'keyword', 100)
  const columnLabel = readOptionalText(args, 'columnLabel', 120)
  if (sourceId === null || keyword === null || columnLabel === null)
    return { status: 'error', message: 'invalid arguments: string parameter is too long or not a string' }

  let tags: string[] | undefined
  if (args.tags !== undefined) {
    if (!Array.isArray(args.tags) || args.tags.length > 5 || args.tags.some(tag => typeof tag !== 'string'))
      return { status: 'error', message: 'invalid arguments: tags must be an array of at most 5 strings' }
    tags = args.tags.map(tag => String(tag).trim().slice(0, 10)).filter(Boolean)
  }

  let limit: number | undefined
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 50)
      return { status: 'error', message: 'invalid arguments: limit must be an integer (1..50)' }
    limit = args.limit
  }

  return { status: 'ok', value: { sourceId, keyword, columnLabel, tags, limit } }
}

/** business_reference_data_lookup_codes 入参 */
export function parseLookupArgs(args: Record<string, unknown>): ParsedArgs<{ requests: McpLookupRequest[] }> {
  const raw = args.requests
  if (!Array.isArray(raw) || !raw.length || raw.length > 20)
    return { status: 'error', message: 'invalid arguments: requests must be an array (1..20)' }

  const requests: McpLookupRequest[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      return { status: 'error', message: 'invalid arguments: each request must be an object' }
    const request = item as Record<string, unknown>

    const source = readOptionalText(request, 'source', 100)
    const sourceId = readOptionalText(request, 'sourceId', 64)
    if (source === null || sourceId === null)
      return { status: 'error', message: 'invalid arguments: source/sourceId must be strings within length limits' }
    if (!source && !sourceId)
      return { status: 'error', message: 'invalid arguments: each request requires source or sourceId' }

    const parsed = parseMatchConditions(request.matches, 5)
    if (!parsed.matches)
      return { status: 'error', message: `invalid arguments: matches ${parsed.error}` }

    requests.push({ source, sourceId, matches: parsed.matches })
  }

  return { status: 'ok', value: { requests } }
}

/** business_reference_data_rows 入参 */
export function parseRowsArgs(args: Record<string, unknown>): ParsedArgs<McpRowsQuery> {
  const source = readOptionalText(args, 'source', 100)
  const sourceId = readOptionalText(args, 'sourceId', 64)
  if (source === null || sourceId === null)
    return { status: 'error', message: 'invalid arguments: source/sourceId must be strings within length limits' }
  if (!source && !sourceId)
    return { status: 'error', message: 'invalid arguments: source or sourceId is required' }

  let columns: string[] | undefined
  if (args.columns !== undefined) {
    if (!Array.isArray(args.columns) || args.columns.length > 60)
      return { status: 'error', message: 'invalid arguments: columns must be an array of at most 60 strings' }
    if (args.columns.some(column => typeof column !== 'string' || column.length > 120))
      return { status: 'error', message: 'invalid arguments: each column must be a string within 120 characters' }
    columns = args.columns.map(column => String(column).trim()).filter(Boolean)
  }

  let filters: LookupMatchInput[] | undefined
  if (args.filters !== undefined) {
    const parsed = parseMatchConditions(args.filters, 5)
    if (!parsed.matches)
      return { status: 'error', message: `invalid arguments: filters ${parsed.error}` }
    filters = parsed.matches
  }

  let limit: number | undefined
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 5000)
      return { status: 'error', message: 'invalid arguments: limit must be an integer (1..5000)' }
    limit = args.limit
  }

  let offset: number | undefined
  if (args.offset !== undefined) {
    if (typeof args.offset !== 'number' || !Number.isInteger(args.offset) || args.offset < 0)
      return { status: 'error', message: 'invalid arguments: offset must be a non-negative integer' }
    offset = args.offset
  }

  return { status: 'ok', value: { source, sourceId, columns, filters, limit, offset } }
}
