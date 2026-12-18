import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, In, JsonContains, Repository, DataSource as TypeOrmDataSource } from 'typeorm'
import { CHANGE_ACTION, MAX_CELL_LENGTH, ROW_ORIGIN } from '../business-reference-data.constant'

import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import { fingerprintOfColumns } from '../lib/diff'
import { ArchivedRow, archivedRowFields, archiveRows, RowHistoryReason } from '../lib/row-history'
import { reserveRowOrd, writeTransaction } from '../lib/write-lease'
import { ReferenceTableService } from './reference-table.service'

export interface ListRowsQuery {
  page?: number
  pageSize?: number
  keyword?: string
}

export interface ListRowHistoryQuery {
  page?: number
  pageSize?: number
  reason?: RowHistoryReason
  batchId?: string
}

function cellText(value: unknown): string {
  const text = String(value ?? '')
  if (text.length > MAX_CELL_LENGTH)
    throw new BadRequestException(`单元格超过 ${MAX_CELL_LENGTH} 字，请缩短后保存`)
  return text
}

const ROW_CHUNK = 500

@Injectable()
export class ReferenceRowService {
  constructor(
    @InjectRepository(ReferenceRowEntity) private readonly rows: Repository<ReferenceRowEntity>,
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    private readonly dataSource: TypeOrmDataSource,
    private readonly sourceService: ReferenceTableService,
  ) {}

  /** 行列表：只返回当前表、未删除的行（管理侧口径，永远过滤已删除） */
  async list(sourceId: string, query: ListRowsQuery) {
    await this.sourceService.getOrFail(sourceId)
    const columnMap = await this.columnMap(sourceId)
    const page = Math.max(1, Number(query.page) || 1)
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50))

    const qb = this.rows.createQueryBuilder('r')
      .where('r.source_id = :sourceId', { sourceId })
      .andWhere('r.deleted = false')

    if (query.keyword?.trim()) {
      qb.andWhere(`EXISTS (
        SELECT 1 FROM jsonb_each_text(r.cells) AS cell(key, value)
        WHERE cell.key = ANY(CAST(:cellKeys AS text[])) AND cell.value ILIKE :kw
      )`, { cellKeys: [...columnMap.values()].map(column => String(column.ord)), kw: `%${query.keyword.trim()}%` })
    }

    const [items, total] = await qb
      .orderBy('r.ord', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    return {
      items: items.map(row => this.toDto(row, columnMap)),
      total,
      page,
      pageSize,
    }
  }

  /** 手动新增行，检查当前表内的整行内容。 */
  async add(sourceId: string, cells: Record<string, string>, operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, () => this.addLocked(sourceId, cells, operatorId))
  }

  private async addLocked(sourceId: string, cells: Record<string, string>, operatorId: number) {
    await this.sourceService.getOrFail(sourceId)
    const columnMap = await this.columnMap(sourceId)
    const normalized = this.normalizeCells(cells, columnMap)
    if (!Object.values(normalized).some(value => value.trim()))
      throw new BadRequestException('请至少填写一个单元格')

    const cellKeys = [...columnMap.values()].map(column => String(column.ord))
    if (await this.hasDuplicate(sourceId, normalized, cellKeys))
      throw new BadRequestException('新增内容与现有数据完全一致，无法区分，请修改后再保存')

    let rowCount = 0

    await writeTransaction(this.dataSource, async (manager) => {
      const ord = await reserveRowOrd(manager, sourceId, 1)
      await insertRows(manager, {
        sourceId,
        rows: [{
          cells: normalized,
          origin: ROW_ORIGIN.MANUAL,
          manualColumns: Object.keys(normalized),
          ord,
        }],
        operatorId,
      })

      await manager.update(ReferenceTableEntity, { id: sourceId }, { updateBy: operatorId })
      rowCount = (await this.sourceService.recountStats(sourceId, manager)).rowCount
    })

    await this.sourceService.writeLog({
      sourceId,
      action: CHANGE_ACTION.ROW_INSERT,
      after: { origin: ROW_ORIGIN.MANUAL, rowCount },
      operatorId,
    })

    return { rowCount }
  }

  /** 单元格修改：直接更新当前行并记录操作日志 */
  async update(sourceId: string, rowId: string, input: {
    changes?: Record<string, string>
    expectedUpdatedAt?: string
  }, operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, () => this.updateLocked(sourceId, rowId, input, operatorId))
  }

  private async updateLocked(sourceId: string, rowId: string, input: {
    changes?: Record<string, string>
    expectedUpdatedAt?: string
  }, operatorId: number) {
    await this.sourceService.getOrFail(sourceId)
    const row = await this.getRowOrFail(sourceId, rowId)

    if (input.expectedUpdatedAt && new Date(input.expectedUpdatedAt).getTime() !== new Date(row.updatedAt).getTime())
      throw new BadRequestException('该行已被其他人修改，请刷新后重试')

    const columnMap = await this.columnMap(sourceId)
    const before: Record<string, string> = {}
    const after: Record<string, string> = {}
    const labelsByOrd: Record<string, string> = {}
    const manualColumns = new Set(row.manualColumns ?? [])

    for (const [columnId, rawValue] of Object.entries(input.changes ?? {})) {
      const column = columnMap.get(columnId)
      if (!column)
        continue
      const value = cellText(rawValue)
      const cellKey = String(column.ord)
      const previous = row.cells?.[cellKey] ?? ''
      if (value === previous) {
        manualColumns.add(cellKey)
        continue
      }
      before[cellKey] = previous
      after[cellKey] = value
      labelsByOrd[cellKey] = column.label
      row.cells = { ...(row.cells ?? {}), [cellKey]: value }
      manualColumns.add(cellKey)
    }

    if (!Object.keys(after).length)
      return this.toDto(row, columnMap)

    const cellKeys = [...columnMap.values()].map(column => String(column.ord))
    if (await this.hasDuplicate(sourceId, row.cells, cellKeys, row.id))
      throw new BadRequestException('修改后与现有行的整行内容重复，请调整后保存')

    row.manualColumns = [...manualColumns]
    row.updateBy = operatorId
    row.updatedAt = new Date(Math.max(Date.now(), new Date(row.updatedAt).getTime() + 1))
    await writeTransaction(this.dataSource, async (manager) => {
      await manager.getRepository(ReferenceRowEntity).save(row)
      await this.sourceService.writeRecoveryLog(manager, {
        sourceId,
        rowId: row.id,
        action: CHANGE_ACTION.ROW_UPDATE,
        before: { cellsByOrd: before, labelsByOrd },
        after: { cellsByOrd: after, labelsByOrd },
        operatorId,
      })
    })
    return this.toDto(row, columnMap)
  }

  /** 删除行并更新统计。 */
  async remove(sourceId: string, rowId: string, operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, () => this.removeLocked(sourceId, rowId, operatorId))
  }

  private async removeLocked(sourceId: string, rowId: string, operatorId: number) {
    await this.sourceService.getOrFail(sourceId)
    const row = await this.getRowOrFail(sourceId, rowId)

    // 删除与计数重算同一事务，避免"行已删、计数没更新"的半成功
    const { rowCount } = await writeTransaction(this.dataSource, async (manager) => {
      await archiveRows(manager, sourceId, 'delete', operatorId, [row.id])
      return this.sourceService.recountStats(sourceId, manager)
    })

    // 审计日志刻意留在事务外（尽力而为，不阻塞业务写入）
    await this.sourceService.writeLog({
      sourceId,
      rowId: row.id,
      action: CHANGE_ACTION.ROW_DELETE,
      operatorId,
    })
    return { deleted: true, rowCount }
  }

  /** 批量删除行：全部删除当前数据 */
  async batchRemove(sourceId: string, ids: string[], operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, () => this.batchRemoveLocked(sourceId, ids, operatorId))
  }

  private async batchRemoveLocked(sourceId: string, ids: string[], operatorId: number) {
    if (!ids?.length)
      throw new BadRequestException('请先选择数据行')

    const source = await this.sourceService.getOrFail(sourceId)
    const rows = await this.rows.find({
      where: { id: In(ids), sourceId, deleted: false },
    })
    if (!rows.length)
      return { deleted: 0, rowCount: source.rowCount }

    // 批量删除与计数重算同一事务
    const { rowCount } = await writeTransaction(this.dataSource, async (manager) => {
      await archiveRows(manager, sourceId, 'delete', operatorId, rows.map(row => row.id))
      return this.sourceService.recountStats(sourceId, manager)
    })

    // 日志一次批量写入（不做 N 条独立语句）
    await this.sourceService.writeLogs(rows.map(row => ({
      sourceId,
      rowId: row.id,
      action: CHANGE_ACTION.ROW_DELETE,
      operatorId,
    })))
    return { deleted: rows.length, rowCount }
  }

  async listHistory(sourceId: string, query: ListRowHistoryQuery) {
    const page = query.page ?? 1
    const pageSize = query.pageSize ?? 30
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      if (!await manager.existsBy(ReferenceTableEntity, { id: sourceId }))
        throw new NotFoundException('基础数据表不存在')
      const columns = await manager.find(ReferenceColumnEntity, { where: { sourceId }, order: { ord: 'ASC' } })
      const where = 'WHERE source_id = $1 AND ($2::uuid IS NULL OR batch_id = $2) AND ($3::text IS NULL OR reason = $3)'
      const filters = [sourceId, query.batchId ?? null, query.reason ?? null]
      const [{ total }] = await manager.query(`SELECT count(*)::int AS total FROM business_reference_data_row_history ${where}`, filters)
      const items: ArchivedRow[] = await manager.query(`
        SELECT ${archivedRowFields} FROM business_reference_data_row_history ${where}
        ORDER BY ${query.batchId ? 'ord ASC, id ASC' : 'archived_at DESC, id DESC'}
        LIMIT $4 OFFSET $5
      `, [...filters, pageSize, (page - 1) * pageSize])
      return {
        items,
        columns: columns.map(({ ord, label, deleted }) => ({ ord, label, deleted })),
        total,
        page,
        pageSize,
      }
    })
  }

  async restoreHistory(sourceId: string, selection: { historyId: string } | { batchId: string }, operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, async () => {
      await this.sourceService.getOrFail(sourceId)
      const batchId = 'batchId' in selection ? selection.batchId : null
      const result = await writeTransaction(this.dataSource, async (manager) => {
        const archived: ArchivedRow[] = await manager.query(`
          SELECT ${archivedRowFields}
          FROM business_reference_data_row_history
          WHERE source_id = $1 AND ${batchId ? 'batch_id = $2 AND reason IN (\'reimport\', \'restore\')' : 'id = $2'}
          ORDER BY ord
        `, [sourceId, 'batchId' in selection ? selection.batchId : selection.historyId])
        if (!archived.length)
          throw new NotFoundException('历史记录不存在或该批次不可整批恢复')

        const columns = await manager.find(ReferenceColumnEntity, { where: { sourceId, deleted: false } })
        const keys = columns.map(column => String(column.ord))
        const current = batchId
          ? []
          : await manager.find(ReferenceRowEntity, {
              where: { sourceId, deleted: false },
              select: ['cells'],
            })
        const seen = new Set(current.map(row => fingerprintOfColumns(row.cells, keys)))
        for (const row of archived) {
          const fingerprint = fingerprintOfColumns(row.cells, keys)
          if (seen.has(fingerprint))
            throw new BadRequestException('按当前表结构比较时，历史行的整行内容重复，请核对数据')
          seen.add(fingerprint)
        }

        const startOrd = await reserveRowOrd(manager, sourceId, archived.length)
        const replaced = batchId ? await archiveRows(manager, sourceId, 'restore', operatorId) : null
        await insertRows(manager, {
          sourceId,
          operatorId,
          rows: archived.map(({ cells, origin, manualColumns }, index) => ({
            cells,
            origin,
            manualColumns,
            ord: startOrd + index,
          })),
        })
        await manager.update(ReferenceTableEntity, { id: sourceId }, { updateBy: operatorId })
        const { rowCount } = await this.sourceService.recountStats(sourceId, manager)
        return { restored: archived.length, rowCount, historyBatchId: replaced?.batchId ?? null }
      })
      await this.sourceService.writeLog({
        sourceId,
        action: CHANGE_ACTION.ROW_RESTORE,
        after: { ...selection, ...result },
        operatorId,
      })
      return result
    })
  }

  private async hasDuplicate(sourceId: string, cells: Record<string, string>, keys: string[], excludeId?: string) {
    const nonempty = Object.fromEntries(keys.filter(key => cells[key]).map(key => [key, cells[key]]))
    const candidates = await this.rows.find({
      where: { sourceId, deleted: false, cells: JsonContains(nonempty) },
      select: ['id', 'cells'],
    })
    const fingerprint = fingerprintOfColumns(cells, keys)
    return candidates.some(other => other.id !== excludeId && fingerprintOfColumns(other.cells, keys) === fingerprint)
  }

  private async getRowOrFail(sourceId: string, rowId: string) {
    const row = await this.rows.findOne({ where: { id: rowId, sourceId } })
    if (!row || row.deleted)
      throw new NotFoundException('数据行不存在或已删除')
    return row
  }

  private async columnMap(sourceId: string) {
    const columns = await this.columns.find({ where: { sourceId, deleted: false } })
    return new Map(columns.map(column => [column.id, column]))
  }

  private normalizeCells(cells: Record<string, string>, columnMap: Map<string, ReferenceColumnEntity>) {
    const normalized: Record<string, string> = {}
    for (const [columnId, value] of Object.entries(cells ?? {})) {
      const column = columnMap.get(columnId)
      if (column)
        normalized[String(column.ord)] = cellText(value)
    }
    return normalized
  }

  private toDto(row: ReferenceRowEntity, columnMap: Map<string, ReferenceColumnEntity>) {
    const cells: Record<string, string> = {}
    const manualColumns: string[] = []
    const manualKeys = new Set(row.manualColumns ?? [])
    for (const column of columnMap.values()) {
      const key = String(column.ord)
      if (Object.hasOwn(row.cells ?? {}, key))
        cells[column.id] = row.cells[key]
      if (manualKeys.has(key))
        manualColumns.push(column.id)
    }
    return {
      id: row.id,
      ord: row.ord,
      cells,
      origin: row.origin,
      manualColumns,
      updatedAt: row.updatedAt,
    }
  }
}

/** 批量插入行：手工新增会复制整版数据，按批提交避免单条 SQL 过大 */
async function insertRows(manager: EntityManager, input: {
  sourceId: string
  rows: Array<{
    cells: Record<string, string>
    origin: string
    manualColumns: string[]
    ord: number
  }>
  operatorId: number
}) {
  for (let index = 0; index < input.rows.length; index += ROW_CHUNK) {
    const chunk = input.rows.slice(index, index + ROW_CHUNK)
    await manager.insert(ReferenceRowEntity, chunk.map(row => ({
      sourceId: input.sourceId,
      ord: row.ord,
      cells: row.cells,
      origin: row.origin,
      manualColumns: row.manualColumns,
      createBy: input.operatorId,
      updateBy: input.operatorId,
    })))
  }
}
