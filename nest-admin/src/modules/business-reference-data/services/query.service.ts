import { Readable } from 'node:stream'
import { BadRequestException, Injectable, Logger, NotFoundException, RequestTimeoutException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, QueryRunner, Repository } from 'typeorm'

import { EXPORT_TIMEOUT_MS } from '../business-reference-data.constant'
import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import { csvCell, exportFileName, MAINTENANCE_CSV_MARKER } from '../lib/export'

/** 多列等值过滤条件（列 id + 期望值） */
export interface RowFilter {
  columnId: string
  value: string
}

/** 单次查询允许的最大过滤条件数 */
const MAX_FILTERS = 10

/** 导出一批读取的行数：避免一次性把整表行加载进内存 */
const EXPORT_CHUNK = 2000

interface ExportBatch {
  source: ReferenceTableEntity
  columns: ReferenceColumnEntity[]
  chunk: ReferenceRowEntity[]
}

function remainingExportTime(deadline: number) {
  const remaining = deadline - Date.now()
  if (remaining <= 0)
    throw new RequestTimeoutException('导出超时，请稍后重试')
  return remaining
}

/** 业务基础数据查询与导出。 */
@Injectable()
export class ReferenceQueryService {
  private readonly logger = new Logger(ReferenceQueryService.name)
  constructor(
    @InjectRepository(ReferenceTableEntity) private readonly sources: Repository<ReferenceTableEntity>,
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    @InjectRepository(ReferenceRowEntity) private readonly rows: Repository<ReferenceRowEntity>,
  ) {}

  /**
   * 导出矩阵（JSON）：scope=active 只导有效列，all 导全部未删除列。
   *
   * 行按 ord 分块读取（每批 2000），避免一次性把整表行加载到数据库驱动内存；
   * 整体有 30 秒超时保护，超时直接报错而不是把连接挂死。
   */
  async exportMatrix(sourceId: string, scope: string) {
    const deadline = Date.now() + EXPORT_TIMEOUT_MS
    const matrix: string[][] = []
    let name = ''
    let rowCount = 0

    for await (const { source, columns, chunk } of this.iterateExport(sourceId, scope, deadline)) {
      if (!matrix.length) {
        name = source.name
        matrix.push(columns.map(column => column.label))
      }
      for (const row of chunk) {
        if (rowCount >= 5000)
          throw new BadRequestException('超过 5000 行，请使用 CSV 导出')
        matrix.push(columns.map(column => row.cells?.[column.ord] ?? ''))
        rowCount++
      }
    }

    return {
      fileName: exportFileName(name, 'xlsx'),
      matrix,
      columnCount: matrix[0].length,
      rowCount,
    }
  }

  /**
   * 流式导出 CSV：逐批读取、逐批写出，内存占用与表大小无关。
   *
   * 社区版 xlsx 只能一次性生成工作簿，大表会吃满内存，因此大数据量走 CSV 流。
   * 首批读取成功后，控制器把剩余数据流接到响应上。
   */
  async exportCsvStream(sourceId: string, scope: string) {
    const deadline = Date.now() + EXPORT_TIMEOUT_MS
    const batches = this.iterateExport(sourceId, scope, deadline)
    // 确认首批可读后才交给 HTTP 层，避免数据库失败时已经返回 200。
    const first = await batches.next()
    if (!first.value)
      throw new BadRequestException('该基础数据表没有可导出的列')

    const stream = Readable.from(this.csvChunks(first.value, batches, scope === 'all', deadline))
    const timer = setTimeout(() => {
      stream.destroy(new RequestTimeoutException('导出超时，请稍后重试'))
    }, Math.max(1, deadline - Date.now()))
    timer.unref()
    stream.once('close', () => {
      clearTimeout(timer)
      // 下载可能在消费首个 chunk 前就关闭，此时仍需释放已取得的连接。
      batches.return(undefined).catch(() => this.logger.warn(`关闭 CSV 导出连接失败 sourceId=${sourceId}`))
    })
    return { fileName: exportFileName(first.value.source.name, 'csv'), stream }
  }

  private async* csvChunks(first: ExportBatch, batches: AsyncGenerator<ExportBatch, void>, maintenance: boolean, deadline: number) {
    const { columns } = first
    try {
      remainingExportTime(deadline)
      yield `\uFEFF${maintenance ? `${MAINTENANCE_CSV_MARKER}\r\n` : ''}${columns.map(column => csvCell(column.label, maintenance)).join(',')}\r\n`
      let batch = first
      while (true) {
        remainingExportTime(deadline)
        if (batch.chunk.length) {
          let buffer = ''
          for (const row of batch.chunk)
            buffer += `${columns.map(column => csvCell(row.cells?.[column.ord] ?? '', maintenance)).join(',')}\r\n`
          yield buffer
        }
        const next = await batches.next()
        if (!next.value)
          return
        batch = next.value
      }
    }
    finally {
      await batches.return(undefined)
    }
  }

  private async exportContext(sourceId: string, scope: string, runner: QueryRunner, deadline: number) {
    await this.setExportStatementTimeout(runner, deadline)
    const source = await this.getSource(sourceId, runner.manager.getRepository(ReferenceTableEntity))
    await this.setExportStatementTimeout(runner, deadline)

    const columns = await runner.manager.getRepository(ReferenceColumnEntity).find({
      where: scope === 'all' ? { sourceId, deleted: false } : { sourceId, deleted: false, active: true },
      order: { ord: 'ASC' },
    })
    if (!columns.length)
      throw new BadRequestException('该基础数据表没有可导出的列')

    return { source, columns }
  }

  private async setExportStatementTimeout(runner: QueryRunner, deadline: number) {
    await runner.query('SELECT set_config(\'statement_timeout\', $1, true)', [String(remainingExportTime(deadline))])
  }

  /**
   * 在同一数据库快照内读表头和行，按 (ord, id) 分块。
   *
   * 用复合游标而不是 offset，翻页代价恒定；同 ord 的行也不会漏读。
   */
  private async* iterateExport(sourceId: string, scope: string, deadline: number): AsyncGenerator<ExportBatch, void> {
    const runner = this.rows.manager.connection.createQueryRunner()
    await runner.connect()
    try {
      remainingExportTime(deadline)
      await runner.startTransaction('REPEATABLE READ')
      await runner.query('SET TRANSACTION READ ONLY')
      const context = await this.exportContext(sourceId, scope, runner, deadline)
      let lastOrd = -1
      let lastId = '0'

      while (true) {
        await this.setExportStatementTimeout(runner, deadline)
        const chunk = await this.rows.createQueryBuilder('r')
          .setQueryRunner(runner)
          .where('r.source_id = :sourceId', { sourceId })
          .andWhere('r.deleted = false')
          .andWhere('(r.ord, r.id) > (:lastOrd, :lastId)', { lastOrd, lastId })
          .orderBy('r.ord', 'ASC')
          .addOrderBy('r.id', 'ASC')
          .limit(EXPORT_CHUNK)
          .getMany()

        remainingExportTime(deadline)
        if (chunk.length || lastOrd === -1)
          yield { ...context, chunk }
        if (chunk.length < EXPORT_CHUNK)
          break

        const last = chunk[chunk.length - 1]
        lastOrd = last.ord
        lastId = last.id
      }
    }
    catch (error) {
      if ((error as { driverError?: { code?: string } }).driverError?.code === '57014')
        throw new RequestTimeoutException('导出超时，请稍后重试')
      throw error
    }
    finally {
      try {
        if (runner.isTransactionActive)
          await runner.rollbackTransaction()
      }
      finally {
        await runner.release()
      }
    }
  }

  /** 对外：基础数据表元数据 + 有效列定义；已删除的源直接拒绝 */
  async publicSource(sourceId: string) {
    const source = await this.sources.findOne({ where: { id: sourceId } })
    if (!source || source.deleted)
      throw new NotFoundException('基础数据表不存在或已删除')

    const columns = await this.columns.find({
      where: { sourceId, deleted: false, active: true },
      order: { ord: 'ASC' },
    })
    return {
      id: source.id,
      name: source.name,
      description: source.description,
      rowCount: source.rowCount,
      columns: columns.map(column => ({ id: column.id, label: column.label, ord: column.ord })),
    }
  }

  /**
   * 对外：按列值过滤查询（单列或多列 AND，条件为空则返回全部）。
   *
   * 只允许用有效列做条件：停用列既不返回也不允许被检索，避免对外口径错位。
   */
  async publicRowsByFilters(sourceId: string, filters: RowFilter[], page: number, pageSize: number) {
    const context = await this.publicSource(sourceId)
    const ordById = new Map(context.columns.map(column => [column.id, column.ord]))
    const safePage = Math.max(1, Number(page) || 1)
    const safeSize = Math.min(200, Math.max(1, Number(pageSize) || 50))

    const conditions = (filters ?? []).filter(item => item && item.columnId)
    if (conditions.length > MAX_FILTERS)
      throw new BadRequestException(`过滤条件最多 ${MAX_FILTERS} 个`)

    for (const condition of conditions) {
      if (!ordById.has(condition.columnId))
        throw new BadRequestException('只能按有效列过滤，请重新获取基础数据表字段后再试')
    }

    const qb = this.rows.createQueryBuilder('r')
      .where('r.source_id = :sourceId', { sourceId })
      .andWhere('r.deleted = false')

    conditions.forEach((condition, index) => {
      qb.andWhere(`(r.cells ->> :col${index}) = :val${index}`, {
        [`col${index}`]: String(ordById.get(condition.columnId)),
        [`val${index}`]: String(condition.value ?? ''),
      })
    })

    const [items, total] = await qb
      .orderBy('r.ord', 'ASC')
      .skip((safePage - 1) * safeSize)
      .take(safeSize)
      .getManyAndCount()

    return {
      source: context,
      items: items.map(row => this.toPublicRow(row, context.columns)),
      total,
      page: safePage,
      pageSize: safeSize,
    }
  }

  /** 对外：分页读取（按有效列投影） */
  async publicRowsPage(sourceId: string, page: number, pageSize: number) {
    return this.publicRowsByFilters(sourceId, [], page, pageSize)
  }

  private toPublicRow(row: ReferenceRowEntity, columns: Array<{ id: string, label: string, ord: number }>) {
    const values: Record<string, string> = {}
    const cells: Record<string, string> = {}
    for (const column of columns) {
      const value = row.cells?.[column.ord] ?? ''
      values[column.label] = value
      cells[column.id] = value
    }
    return {
      id: row.id,
      ord: row.ord,
      cells,
      values,
      updatedAt: row.updatedAt,
    }
  }

  private async getSource(sourceId: string, repository = this.sources) {
    const source = await repository.findOne({ where: { id: sourceId } })
    if (!source || source.deleted)
      throw new NotFoundException('基础数据表不存在或已删除')
    return source
  }

  async findByIds(ids: string[]) {
    if (!ids.length)
      return []
    return this.rows.find({ where: { id: In(ids) } })
  }
}
