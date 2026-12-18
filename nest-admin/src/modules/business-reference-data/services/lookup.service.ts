import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'

import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import {
  clampRowLimit,
  findColumn,
  LOOKUP_CONCURRENCY,
  LOOKUP_MAX_CANDIDATES,
  LOOKUP_MAX_MATCHES,
  LOOKUP_MAX_REQUESTS,
  LookupMatchCondition,
  LookupMatchInput,
  LookupMatchMode,
  LookupNormalize,
  mapWithConcurrency,
  normalizeLookupValue,
  resolveRowColumns,
  rowMatchesAll,
  ROWS_MAX_FILTERS,
  sqlMatchClause,
  sqlNormalizeExpression,
  sqlSortLengthExpression,
  toMatchMode,
  toNormalizeMode,
} from '../lib/lookup'

export interface LookupSchemaQuery {
  sourceId?: string
  tags?: string[]
  keyword?: string
  columnLabel?: string
  limit?: number
}

export interface LookupRowsQuery {
  /** 数据源名称（与 sourceId 二选一，优先 sourceId） */
  source?: string
  sourceId?: string
  /** 投影列表头（支持别名）；不传返回全部有效列 */
  columns?: string[]
  /** 过滤条件，列之间为 AND；不传返回整表 */
  filters?: LookupMatchInput[]
  limit?: number
  offset?: number
}

export interface LookupRowsResult {
  source: string
  sourceId: string
  columns: Array<{ id: string, label: string }>
  rows: Array<{ rowId: string, values: Record<string, string> }>
  count: number
  offset: number
  limit: number
  /** 还有下一页（按 limit+1 探测，不做 count） */
  truncated: boolean
}

export interface LookupRequestInput {
  /** 数据源名称（与 sourceId 二选一，优先 sourceId） */
  source?: string
  sourceId?: string
  /** 多列匹配条件，列之间为 AND */
  matches: LookupMatchInput[]
}

export type LookupStatus = 'matched' | 'ambiguous' | 'not_found' | 'error'

export interface LookupCandidate {
  rowId: string
  values: Record<string, string>
}

export interface LookupMatchEcho {
  column: string
  columnId: string
  value: string
  normalize: LookupNormalize
  match: LookupMatchMode
}

export interface LookupItemResult {
  source: string
  sourceId: string | null
  status: LookupStatus
  matches: LookupMatchEcho[]
  candidates: LookupCandidate[]
  truncated?: boolean
  message?: string
}

interface ColumnMatch {
  sourceId: string
  sourceName: string
  columnId: string
  label: string
  active: boolean
  present: boolean
}

interface PreparedRequest {
  label: string
  source: ReferenceTableEntity | null
  request: LookupRequestInput
  error?: string
}

/** LIKE 模式里的通配符转义：用户输入的表头片段按字面匹配 */
function escapeLike(raw: string) {
  return raw.replace(/[\\%_]/g, ch => `\\${ch}`)
}

/**
 * 对外 MCP 查询：schema 发现 + 按列批量取值。
 *
 * 口径与页面/AI 只读查询一致：只查当前表、未删除的行。
 * 不维护额外的查询契约表：调用方直接指定数据源与匹配列（表头或列 id），
 * 多列 AND 精确匹配；返回值固定为数据源的全部「有效列」。
 */
@Injectable()
export class ReferenceLookupService {
  constructor(
    @InjectRepository(ReferenceTableEntity) private readonly sources: Repository<ReferenceTableEntity>,
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    @InjectRepository(ReferenceRowEntity) private readonly rowRepo: Repository<ReferenceRowEntity>,
  ) {}

  // ---------------------------------------------------------------------------
  // schema 发现
  // ---------------------------------------------------------------------------

  /**
   * 发现可用数据源、表头与列状态。
   *
   * - sourceId：返回该源的完整表头（含 active / present）
   * - tags / keyword：按源过滤
   * - columnLabel：反查哪些源含该表头（用于"该查哪张表"）
   * - 无参：按更新时间倒序返回全部数据源及其表头
   */
  async schema(query: LookupSchemaQuery) {
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20))
    const keyword = query.keyword?.trim() ?? ''
    const rawLabel = query.columnLabel?.trim() ?? ''
    const tags = (query.tags ?? []).map(tag => String(tag).trim()).filter(Boolean)

    let sourceIds: string[] | null = query.sourceId?.trim() ? [query.sourceId.trim()] : null

    if (tags.length || keyword) {
      const qb = this.sources.createQueryBuilder('s').where('s.deleted = false')
      if (tags.length) {
        const params: Record<string, string> = {}
        const clauses = tags.map((tag, index) => {
          params[`tag${index}`] = tag
          return `:tag${index} = ANY(s.tags)`
        })
        qb.andWhere(`(${clauses.join(' OR ')})`, params)
      }
      if (keyword) {
        qb.andWhere(
          `(s.name ILIKE :kw OR s.description ILIKE :kw OR EXISTS (SELECT 1 FROM unnest(s.tags) AS t WHERE t ILIKE :kw))`,
          { kw: `%${escapeLike(keyword)}%` },
        )
      }
      const matched = await qb.orderBy('s.updated_at', 'DESC').take(limit).getMany()
      const matchedIds = matched.map(source => source.id)
      sourceIds = sourceIds ? sourceIds.filter(id => matchedIds.includes(id)) : matchedIds
    }

    let columnMatches: ColumnMatch[] = []
    if (rawLabel) {
      const labelKey = normalizeLookupValue(rawLabel)
      const qb = this.columns.createQueryBuilder('c')
        .where('c.deleted = false')
        .andWhere(
          '(c.label ILIKE :like OR c.label_key LIKE :key OR EXISTS (SELECT 1 FROM unnest(c.aliases) AS a WHERE a ILIKE :like))',
          { like: `%${escapeLike(rawLabel)}%`, key: `%${escapeLike(labelKey)}%` },
        )
      if (sourceIds)
        qb.andWhere('c.source_id IN (:...sourceIds)', { sourceIds })
      const matchedColumns = await qb.orderBy('c.ord', 'ASC').take(200).getMany()
      const matchedSourceIds = [...new Set(matchedColumns.map(column => column.sourceId))]
      sourceIds = sourceIds ? sourceIds.filter(id => matchedSourceIds.includes(id)) : matchedSourceIds
      columnMatches = await this.buildColumnMatches(matchedColumns, rawLabel)
    }

    const sources = sourceIds
      ? await this.sources.find({
          where: { id: In(sourceIds.slice(0, limit)), deleted: false },
          order: { updatedAt: 'DESC' },
        })
      : await this.sources.find({ where: { deleted: false }, order: { updatedAt: 'DESC' }, take: limit })

    const columnMap = await this.columnsBySource(sources.map(source => source.id))

    return {
      sources: sources.map(source => this.describeSource(
        source,
        columnMap.get(source.id) ?? [],
      )),
      columnMatches,
      sourceCount: sources.length,
      truncated: sources.length >= limit || columnMatches.length >= 200,
    }
  }

  private async buildColumnMatches(columns: ReferenceColumnEntity[], rawLabel: string): Promise<ColumnMatch[]> {
    const sourceIds = [...new Set(columns.map(column => column.sourceId))]
    const sources = sourceIds.length
      ? await this.sources.find({ where: { id: In(sourceIds) } })
      : []
    const sourceMap = new Map(sources.map(source => [source.id, source]))

    return columns.map(column => ({
      sourceId: column.sourceId,
      sourceName: sourceMap.get(column.sourceId)?.name ?? '',
      columnId: column.id,
      label: column.label,
      active: column.active,
      present: column.present,
    })).sort((a, b) => {
      // 完全相等的表头排在前面，方便调用方直接选
      const exactA = a.label === rawLabel ? 0 : 1
      const exactB = b.label === rawLabel ? 0 : 1
      return exactA - exactB || a.label.localeCompare(b.label, 'zh-CN')
    })
  }

  // ---------------------------------------------------------------------------
  // 批量取值
  // ---------------------------------------------------------------------------

  async lookup(requests: LookupRequestInput[]) {
    if (!Array.isArray(requests) || !requests.length)
      throw new BadRequestException('requests 不能为空')
    if (requests.length > LOOKUP_MAX_REQUESTS)
      throw new BadRequestException(`一次最多 ${LOOKUP_MAX_REQUESTS} 个查询，请合并后重试`)

    const ids = new Set<string>()
    const names = new Set<string>()
    for (const request of requests) {
      const sourceId = String(request?.sourceId ?? '').trim()
      const sourceName = String(request?.source ?? '').trim()
      if (sourceId)
        ids.add(sourceId)
      if (sourceName)
        names.add(sourceName)
    }

    const [byIdRows, byNameRows] = await Promise.all([
      ids.size ? this.sources.find({ where: { id: In([...ids]), deleted: false } }) : Promise.resolve([]),
      names.size ? this.sources.find({ where: { name: In([...names]), deleted: false } }) : Promise.resolve([]),
    ])

    const sourceById = new Map(byIdRows.map(source => [source.id, source]))
    const sourceByName = new Map<string, ReferenceTableEntity | null>(byNameRows.map(source => [source.name, source]))
    const unresolved = [...names].filter(name => !sourceByName.has(name))
    if (unresolved.length) {
      const all = await this.sources.find({ where: { deleted: false } })
      for (const name of unresolved) {
        const hits = all.filter(source => normalizeLookupValue(source.name) === normalizeLookupValue(name))
        if (hits.length === 1)
          sourceByName.set(name, hits[0])
        else if (hits.length > 1)
          sourceByName.set(name, null)
      }
    }

    const prepared = requests.map((request, index) =>
      this.prepareRequest(request, index, sourceById, sourceByName),
    )
    const columnsBySource = await this.columnsBySource(
      [...new Set(prepared.map(item => item.source?.id).filter((id): id is string => !!id))],
    )

    const items = await mapWithConcurrency(prepared, LOOKUP_CONCURRENCY, item => this.lookupOne(item, columnsBySource))

    const summary: Record<LookupStatus, number> = { matched: 0, ambiguous: 0, not_found: 0, error: 0 }
    for (const item of items)
      summary[item.status]++

    return { items, count: items.length, summary }
  }

  // ---------------------------------------------------------------------------
  // 整表读行
  // ---------------------------------------------------------------------------

  /**
   * 按源读取整表（可投影列、可过滤、可分页）。
   *
   * 用于技能侧需要「拿到字典全表再本地匹配」的场景（包含匹配、别名、模糊收敛），
   * 与 lookup 共用「当前表 + 未删除行 + 有效列」口径，单元格形状同样是 { 表头: 值 }。
   */
  async rows(query: LookupRowsQuery): Promise<LookupRowsResult> {
    const source = await this.resolveSource(query.source, query.sourceId)
    if (!source) {
      const label = String(query.sourceId ?? '').trim() || String(query.source ?? '').trim()
      throw new BadRequestException(label ? `数据源「${label}」不存在或已删除` : '需要提供数据源名称 source 或数据源 id sourceId')
    }

    const usable = (await this.columnsBySource([source.id])).get(source.id) ?? []
    const active = usable.filter(column => column.active && column.present)
    if (!active.length)
      throw new BadRequestException('数据源没有可用列（有效列且当前表存在）')

    const projection = resolveRowColumns(active, query.columns)
    if (projection.status === 'error')
      throw new BadRequestException(projection.message)
    const projected = new Set(projection.columns.map(column => column.id))
    const outputColumns = active.filter(column => projected.has(column.id))

    const rawFilters = Array.isArray(query.filters) ? query.filters : []
    if (rawFilters.length > ROWS_MAX_FILTERS)
      throw new BadRequestException(`过滤条件最多 ${ROWS_MAX_FILTERS} 个`)

    let conditions: LookupMatchCondition[] = []
    if (rawFilters.length) {
      const built = this.buildConditions(active, rawFilters)
      if ('error' in built)
        throw new BadRequestException(built.error)
      conditions = built.conditions
    }

    const limit = clampRowLimit(query.limit)
    const offset = Math.max(0, Math.floor(Number(query.offset) || 0))
    // 多取一行判断是否还有下一页，省掉一次 count
    const page = await this.queryRows(source.id, conditions, limit + 1, offset)
    const truncated = page.length > limit
    const rows = truncated ? page.slice(0, limit) : page

    return {
      source: source.name,
      sourceId: source.id,
      columns: outputColumns.map(column => ({ id: column.id, label: column.label })),
      rows: rows.map(row => ({
        rowId: row.id,
        values: Object.fromEntries(outputColumns.map(column => [column.label, row.cells?.[column.ord] ?? ''])),
      })),
      count: rows.length,
      offset,
      limit,
      truncated,
    }
  }

  /** 按名称/id 定位单个未删除业务基础数据；名称未精确命中时按归一化名称兜底 */
  private async resolveSource(sourceName: unknown, sourceId: unknown) {
    const id = String(sourceId ?? '').trim()
    if (id)
      return (await this.sources.findOne({ where: { id, deleted: false } })) ?? null
    const name = String(sourceName ?? '').trim()
    if (!name)
      return null
    const exact = await this.sources.findOne({ where: { name, deleted: false } })
    if (exact)
      return exact
    const key = normalizeLookupValue(name)
    const all = await this.sources.find({ where: { deleted: false } })
    const hits = all.filter(source => normalizeLookupValue(source.name) === key)
    if (hits.length > 1)
      throw new BadRequestException('表名匹配到多个结果，请指定 sourceId')
    return hits[0] ?? null
  }

  private prepareRequest(
    request: LookupRequestInput,
    index: number,
    sourceById: Map<string, ReferenceTableEntity>,
    sourceByName: Map<string, ReferenceTableEntity | null>,
  ): PreparedRequest {
    const sourceId = String(request?.sourceId ?? '').trim()
    const sourceName = String(request?.source ?? '').trim()
    const label = sourceName || sourceId || `#${index + 1}`

    if (!sourceId && !sourceName)
      return { label, source: null, request, error: '需要提供数据源名称 source 或数据源 id sourceId' }

    const source = sourceId
      ? sourceById.get(sourceId)
      : sourceByName.get(sourceName)
    if (source === null)
      return { label, source: null, request, error: '表名匹配到多个结果，请指定 sourceId' }
    if (!source)
      return { label, source: null, request, error: sourceId ? `数据源 ${sourceId} 不存在或已删除` : `数据源「${sourceName}」不存在或已删除` }

    return { label, source, request }
  }

  private async lookupOne(
    prepared: PreparedRequest,
    columnsBySource: Map<string, ReferenceColumnEntity[]>,
  ): Promise<LookupItemResult> {
    const { source, request, label } = prepared
    if (prepared.error || !source)
      return this.errorItem(label, source?.id ?? null, prepared.error ?? '数据源不存在')

    // 匹配与返回都只使用「有效且当前表存在」的列
    const usable = (columnsBySource.get(source.id) ?? []).filter(column => column.active && column.present)
    if (!usable.length)
      return this.errorItem(label, source.id, '数据源没有可用列（有效列且当前表存在）')

    const rawMatches = Array.isArray(request?.matches) ? request.matches : []
    if (!rawMatches.length)
      return this.errorItem(label, source.id, 'matches 不能为空')
    if (rawMatches.length > LOOKUP_MAX_MATCHES)
      return this.errorItem(label, source.id, `一次最多 ${LOOKUP_MAX_MATCHES} 个匹配条件`)

    const built = this.buildConditions(usable, rawMatches)
    if ('error' in built)
      return this.errorItem(label, source.id, built.error)
    const conditions = built.conditions

    const rows = await this.queryRows(source.id, conditions, LOOKUP_MAX_CANDIDATES + 1, 0)
    const hits = rows.filter(row => rowMatchesAll(row.cells, conditions))
    if (!hits.length)
      return { source: label, sourceId: source.id, status: 'not_found', matches: built.echoes, candidates: [], message: '未匹配到数据行' }

    const candidates = hits.slice(0, LOOKUP_MAX_CANDIDATES).map(row => ({
      rowId: row.id,
      values: Object.fromEntries(usable.map(column => [column.label, row.cells?.[column.ord] ?? ''])),
    }))

    if (hits.length === 1)
      return { source: label, sourceId: source.id, status: 'matched', matches: built.echoes, candidates }

    return {
      source: label,
      sourceId: source.id,
      status: 'ambiguous',
      matches: built.echoes,
      candidates,
      truncated: hits.length > LOOKUP_MAX_CANDIDATES,
      message: '匹配到多行，请补充匹配列或改用唯一键后重试',
    }
  }

  /**
   * 把调用方的匹配条件解析成「表内列序号 + 归一化值」；任一条件不可用整体报错。
   * lookup 与 rows 共用，保证两条取数路径的列定位与归一化口径一致。
   */
  private buildConditions(
    usable: ReferenceColumnEntity[],
    rawMatches: LookupMatchInput[],
  ): { conditions: LookupMatchCondition[], echoes: LookupMatchEcho[] } | { error: string } {
    const conditions: LookupMatchCondition[] = []
    const echoes: LookupMatchEcho[] = []
    const problems: string[] = []

    for (const match of rawMatches) {
      const selector = this.describeSelector(match)
      const found = findColumn(usable, {
        columnId: match?.columnId === undefined || match?.columnId === null ? undefined : String(match.columnId),
        column: match?.column === undefined || match?.column === null ? undefined : String(match.column),
      })

      if (found.status === 'ambiguous')
        return { error: `列「${selector}」匹配到多列，请改用 columnId：${found.columns.map(column => `${column.label}=${column.id}`).join('，')}` }
      if (found.status === 'not_found') {
        problems.push(`${selector}（未找到该列）`)
        continue
      }

      const mode = toNormalizeMode(match?.normalize)
      const matchMode = toMatchMode(match?.match)
      const value = normalizeLookupValue(match?.value, mode)
      if (!value) {
        problems.push(`${selector}（匹配值为空）`)
        continue
      }

      conditions.push({ cellKey: String(found.column.ord), mode, value, match: matchMode })
      echoes.push({
        column: found.column.label,
        columnId: found.column.id,
        value: String(match?.value ?? ''),
        normalize: mode,
        match: matchMode,
      })
    }

    if (problems.length)
      return { error: `匹配条件不可用：${problems.join('；')}` }
    return { conditions, echoes }
  }

  /** 当前表、未删除行里按全部条件粗筛；take 多取一行用于判定唯一/多行/是否还有下一页 */
  private async queryRows(
    sourceId: string,
    conditions: LookupMatchCondition[],
    take: number,
    offset: number,
  ) {
    const qb = this.rowRepo.createQueryBuilder('r')
      .where('r.source_id = :sourceId', { sourceId })
      .andWhere('r.deleted = false')

    const clauses = conditions.map((condition, index) => {
      qb.setParameter(`k${index}`, condition.cellKey)
      qb.setParameter(`v${index}`, condition.value)
      const expr = sqlNormalizeExpression(`r.cells ->> :k${index}`, condition.mode)
      return sqlMatchClause(expr, condition.match ?? 'exact', `:v${index}`)
    })
    if (clauses.length)
      qb.andWhere(`(${clauses.join(' AND ')})`)

    // 包含匹配时按命中列归一化值长度降序：越长越具体，保证最长命中进入前 5 候选
    const fuzzy = conditions.findIndex(condition => (condition.match ?? 'exact') !== 'exact')
    if (fuzzy >= 0)
      qb.orderBy(sqlSortLengthExpression(`r.cells ->> :k${fuzzy}`, conditions[fuzzy].mode), 'DESC')

    return qb
      .addOrderBy('r.ord', 'ASC')
      .addOrderBy('r.id', 'ASC')
      .skip(offset)
      .take(take)
      .getMany()
  }

  // ---------------------------------------------------------------------------
  // 描述
  // ---------------------------------------------------------------------------

  private describeSelector(match: LookupMatchInput | null | undefined) {
    if (!match || typeof match !== 'object')
      return '(非法条件)'
    const columnId = String(match.columnId ?? '').trim()
    if (columnId)
      return columnId
    const column = String(match.column ?? '').trim()
    return column || '(未指定列)'
  }

  private describeSource(source: ReferenceTableEntity, columns: ReferenceColumnEntity[]) {
    return {
      id: source.id,
      name: source.name,
      description: source.description,
      tags: source.tags,
      rowCount: source.rowCount,
      columnCount: source.columnCount,
      deleted: source.deleted,
      activeColumnCount: columns.filter(column => column.active && column.present).length,
      columns: columns.map(column => ({
        id: column.id,
        label: column.label,
        ord: column.ord,
        active: column.active,
        present: column.present,
      })),
    }
  }

  private async columnsBySource(sourceIds: string[]) {
    const grouped = new Map<string, ReferenceColumnEntity[]>()
    if (!sourceIds.length)
      return grouped
    const columns = await this.columns.find({
      where: { sourceId: In(sourceIds), deleted: false },
      order: { ord: 'ASC' },
    })
    for (const column of columns) {
      const list = grouped.get(column.sourceId) ?? []
      list.push(column)
      grouped.set(column.sourceId, list)
    }
    return grouped
  }

  private errorItem(source: string, sourceId: string | null, message: string): LookupItemResult {
    return { source, sourceId, status: 'error', matches: [], candidates: [], message }
  }
}
