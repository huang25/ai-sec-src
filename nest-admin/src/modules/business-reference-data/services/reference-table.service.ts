import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, Repository, DataSource as TypeOrmDataSource } from 'typeorm'
import { assertDayRange, dayRangeBounds } from '~/common/utils/day-range'
import { CHANGE_ACTION, IMPORT_LOCK_MINUTES } from '../business-reference-data.constant'

import { ReferenceChangeLogEntity } from '../entities/reference-change-log.entity'
import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import { archiveRows } from '../lib/row-history'
import { reserveRowOrd, writeLease, writeTransaction } from '../lib/write-lease'
import { ReferenceTagService, sanitizeTags } from './tag.service'

export interface ListSourceQuery {
  page?: number
  pageSize?: number
  keyword?: string
  tag?: string
  /** 创建时间区间（YYYY-MM-DD，含首尾两天，北京时间切日） */
  startDate?: string
  endDate?: string
}

/**
 * 列数实时统计：有效列数与总列数。
 *
 * 有效列数是 active 状态的派生值，会随"有效列开关"这一高频人工操作变化，
 * 写成缓存字段容易漏同步，且列表很小（单源最多 200 列），实时聚合成本可忽略。
 */
interface ReferenceColumnStats {
  active: number
  total: number
}

/** 变更日志写入参数 */
export interface ReferenceChangeLogInput {
  sourceId: string
  rowId?: string | null
  columnId?: string | null
  action: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  operatorId?: number
  operatorName?: string
}

function toLogRecord(input: ReferenceChangeLogInput) {
  return {
    sourceId: input.sourceId,
    rowId: input.rowId ?? null,
    columnId: input.columnId ?? null,
    action: input.action,
    before: input.before ?? null,
    after: input.after ?? null,
    operatorId: input.operatorId ?? 0,
    operatorName: input.operatorName ?? '',
  }
}

@Injectable()
export class ReferenceTableService implements OnModuleInit {
  private readonly logger = new Logger(ReferenceTableService.name)

  constructor(
    @InjectRepository(ReferenceTableEntity) private readonly sources: Repository<ReferenceTableEntity>,
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    @InjectRepository(ReferenceChangeLogEntity) private readonly logs: Repository<ReferenceChangeLogEntity>,
    private readonly dataSource: TypeOrmDataSource,
    private readonly tagService: ReferenceTagService,
  ) {}

  /** 列表：按名称搜索，可按标签精确筛选，分页返回 */
  async list(query: ListSourceQuery) {
    const page = Math.max(1, Number(query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 10))
    const qb = this.sources.createQueryBuilder('s').where('s.deleted = false')

    const tags = query.tag
      ? query.tag.split(',').map(item => item.trim()).filter(Boolean)
      : []
    if (tags.length) {
      qb.andWhere('s.tags && :tags::varchar[]', { tags })
    }
    if (query.keyword?.trim()) {
      qb.andWhere('s.name ILIKE :kw', { kw: `%${query.keyword.trim()}%` })
    }
    // 创建时间区间（含首尾两天，按北京时间切日）：与列表「创建时间」列同源
    assertDayRange(query.startDate, query.endDate)
    const createdRange = dayRangeBounds(query.startDate, query.endDate)
    if (createdRange.start) {
      qb.andWhere('s.created_at >= :createdFrom', { createdFrom: createdRange.start })
    }
    if (createdRange.endExclusive) {
      qb.andWhere('s.created_at < :createdTo', { createdTo: createdRange.endExclusive })
    }

    const [items, total] = await qb
      .orderBy('s.created_at', 'DESC')
      .addOrderBy('s.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    const columnStats = await this.columnStats(items)

    return {
      items: items.map(source => this.toListItem(source, columnStats)),
      total,
      page,
      pageSize,
    }
  }

  /** 详情包含当前列定义及最近导入信息。 */
  async detail(id: string) {
    const source = await this.getOrFail(id)
    const columns = await this.columns.find({ where: { sourceId: id, deleted: false }, order: { ord: 'ASC' } })
    const columnStats = await this.columnStats([source])
    return {
      ...this.toListItem(source, columnStats),
      columns: columns.map(({ id, label, ord, active, present }) => ({ id, label, ord, active, present })),
    }
  }

  /** 新建统一走文件导入，禁止无列基础数据表。保留旧方法返回可读错误。 */
  async create(_input: { name: string, description?: string, tags?: string[] }, _operatorId: number) {
    throw new BadRequestException('请上传包含表头的文件创建基础数据表，允许仅有表头、不含数据行')
  }

  async updateMeta(id: string, input: { name?: string, description?: string, tags?: string[] }, operatorId: number) {
    return this.withWriteLock(id, () => this.updateMetaLocked(id, input, operatorId))
  }

  private async updateMetaLocked(id: string, input: { name?: string, description?: string, tags?: string[] }, operatorId: number) {
    const source = await this.getOrFail(id)
    const before = { name: source.name, description: source.description, tags: source.tags }

    if (input.name !== undefined) {
      const name = this.normalizeName(input.name)
      if (name !== source.name)
        await this.assertNameAvailable(name, id)
      source.name = name
    }
    if (input.description !== undefined)
      source.description = input.description.trim()
    if (input.tags !== undefined)
      source.tags = sanitizeTags(input.tags)

    source.updateBy = operatorId
    await writeTransaction(this.dataSource, async (manager) => {
      await manager.save(source)
      if (input.tags !== undefined)
        await this.tagService.touch(source.tags, manager)
    })
    await this.writeLog({
      sourceId: id,
      action: CHANGE_ACTION.SOURCE_UPDATE,
      before,
      after: { name: source.name, description: source.description, tags: source.tags },
      operatorId,
    })
    return this.detail(id)
  }

  /** 软删除基础数据表。 */
  async remove(id: string, operatorId: number) {
    return this.withWriteLock(id, () => this.removeLocked(id, operatorId))
  }

  private async removeLocked(id: string, operatorId: number) {
    const source = await this.getOrFail(id)
    await writeTransaction(this.dataSource, async (manager) => {
      const { batchId, count } = await archiveRows(manager, id, 'delete', operatorId)
      await manager.update(ReferenceTableEntity, { id }, { deleted: true, updateBy: operatorId, rowCount: 0 })
      await this.writeRecoveryLog(manager, {
        sourceId: id,
        action: CHANGE_ACTION.SOURCE_DELETE,
        before: { name: source.name, rowCount: count },
        after: { batchId, archivedRows: count },
        operatorId,
      })
    })
    return { deleted: true }
  }

  async restore(id: string, operatorId: number) {
    return writeTransaction(this.dataSource, async (manager) => {
      // Deleted sources cannot acquire the ordinary write lease.
      const source = await manager.findOne(ReferenceTableEntity, {
        where: { id, deleted: true },
        lock: { mode: 'pessimistic_write' },
      })
      if (!source)
        throw new NotFoundException('已删除的基础数据表不存在')
      if (await manager.existsBy(ReferenceTableEntity, { name: source.name, deleted: false }))
        throw new BadRequestException('已有同名基础数据表，请先调整现用表名称')

      const log = await manager.findOne(ReferenceChangeLogEntity, {
        where: { sourceId: id, action: CHANGE_ACTION.SOURCE_DELETE },
        order: { id: 'DESC' },
      })
      const expected = log?.after?.archivedRows
      const batchId = log?.after?.batchId
      if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0 || (expected > 0 && typeof batchId !== 'string'))
        throw new BadRequestException('删除时未记录完整归档，请从备份恢复')
      if (await manager.existsBy(ReferenceRowEntity, { sourceId: id }))
        throw new BadRequestException('已删除的数据源仍包含当前行，请先核对数据')

      if (expected > 0) {
        const ord = await reserveRowOrd(manager, id, expected)
        const [{ count }] = await manager.query(`
          WITH restored AS (
            INSERT INTO business_reference_data_row
              (source_id, ord, cells, origin, manual_columns, create_by, update_by)
            SELECT source_id, $3::integer + row_number() OVER (ORDER BY ord, id) - 1,
              cells, origin, manual_columns, $4, $4
            FROM business_reference_data_row_history
            WHERE source_id = $1 AND batch_id = $2 AND reason = 'delete'
            RETURNING id
          )
          SELECT count(*)::integer AS count FROM restored
        `, [id, batchId, ord, operatorId])
        if (count !== expected)
          throw new BadRequestException('归档行数与删除记录不一致，请从备份核对')
      }

      await manager.update(ReferenceTableEntity, { id }, {
        deleted: false,
        importLockAt: null,
        updateBy: operatorId,
      })
      const { rowCount } = await this.recountStats(id, manager)
      await this.writeRecoveryLog(manager, {
        sourceId: id,
        action: CHANGE_ACTION.SOURCE_RESTORE,
        after: { batchId, rowCount },
        operatorId,
      })
      return { restored: true, rowCount }
    })
  }

  /** Recovery records commit together with the state they describe. */
  async writeRecoveryLog(manager: EntityManager, input: ReferenceChangeLogInput) {
    await manager.insert(ReferenceChangeLogEntity, toLogRecord(input))
  }

  async getOrFail(id: string) {
    const source = await this.sources.findOne({ where: { id } })
    if (!source || source.deleted)
      throw new NotFoundException('基础数据表不存在或已删除')
    return source
  }

  /** 编辑态校验：导入进行中的基础数据表不允许改数据 */
  async assertEditable(source: ReferenceTableEntity) {
    if (await this.isImporting(source))
      throw new BadRequestException('该基础数据表正在导入，请稍后再试')
  }

  async isImporting(source: ReferenceTableEntity): Promise<boolean> {
    if (!source.importLockAt)
      return false
    return Date.now() - new Date(source.importLockAt).getTime() < IMPORT_LOCK_MINUTES * 60 * 1000
  }

  /**
   * 获取导入锁：条件更新，多实例下也只有一个能拿到。
   * 返回 null 表示已有导入进行中。
   */
  async tryLockImport(id: string): Promise<Date | null> {
    const result = await this.sources.createQueryBuilder()
      .update()
      .set({ importLockAt: () => 'date_trunc(\'milliseconds\', clock_timestamp())' })
      .where('id = :id', { id })
      .andWhere('deleted = false')
      .andWhere(`(import_lock_at IS NULL OR import_lock_at < now() - interval '${IMPORT_LOCK_MINUTES} minutes')`)
      .returning('import_lock_at')
      .execute()
    return result.raw[0]?.import_lock_at ?? null
  }

  async withWriteLock<T>(id: string, action: () => Promise<T>): Promise<T> {
    const owner = await this.tryLockImport(id)
    if (!owner)
      throw new BadRequestException('该基础数据表正在更新，请稍后再试')
    try {
      return await writeLease.run({ id, owner }, action)
    }
    finally {
      await this.unlockImport(id, owner)
    }
  }

  async unlockImport(id: string, owner: Date) {
    if (!owner)
      throw new Error('释放写锁需要持有者标识')
    await this.sources.update({ id, importLockAt: owner }, { importLockAt: null })
  }

  async writeLog(input: ReferenceChangeLogInput) {
    try {
      await this.logs.save(this.logs.create(toLogRecord(input)))
    }
    catch {
      this.logger.error(`基础数据表审计写入失败 sourceId=${input.sourceId} action=${input.action}`)
    }
  }

  /**
   * 批量写变更日志：一次 insert，供批量操作（如批量删行）使用。
   *
   * 日志刻意不参与业务事务（审计尽力而为），但批量操作要避免 N 条独立语句。
   */
  async writeLogs(inputs: ReferenceChangeLogInput[]) {
    if (!inputs.length)
      return 0
    try {
      await this.logs.insert(inputs.map(toLogRecord))
      return inputs.length
    }
    catch {
      this.logger.error(`基础数据表批量审计写入失败 count=${inputs.length}`)
      return 0
    }
  }

  private normalizeName(raw: string) {
    const name = String(raw ?? '').trim()
    if (!name)
      throw new BadRequestException('基础数据表名称不能为空')
    if (name.length > 100)
      throw new BadRequestException('基础数据表名称不超过 100 字')
    return name
  }

  private async assertNameAvailable(name: string, excludeId?: string) {
    const exists = await this.sources.createQueryBuilder('s')
      .where('s.deleted = false')
      .andWhere('s.name = :name', { name })
      .andWhere(excludeId ? 's.id <> :excludeId' : '1 = 1', { excludeId })
      .getExists()
    if (exists)
      throw new BadRequestException(`基础数据表名称「${name}」已存在`)
  }

  private toListItem(
    source: ReferenceTableEntity,
    columnStats?: Map<string, ReferenceColumnStats>,
  ) {
    const stats = columnStats?.get(source.id)
    return {
      id: source.id,
      name: source.name,
      description: source.description,
      tags: source.tags ?? [],
      /** 行数取写时维护的缓存字段（读多写少，O(1) 读取） */
      rowCount: source.rowCount,
      /** 总列数：缓存字段；有效列数：实时聚合（随开关变化，避免漏同步） */
      columnCount: stats?.total ?? source.columnCount,
      activeColumnCount: stats?.active ?? source.columnCount,
      fileName: source.fileName,
      fileSize: source.fileSize,
      importedAt: source.importedAt,
      updatedAt: source.updatedAt,
      createdAt: source.createdAt,
    }
  }

  /** 批量取有效列数与总列数：一条聚合搞定，按 source_id 走列索引 */
  private async columnStats(sources: ReferenceTableEntity[]): Promise<Map<string, ReferenceColumnStats>> {
    const ids = sources.map(source => source.id)
    if (!ids.length)
      return new Map()

    const rows = await this.columns.createQueryBuilder('c')
      .select('c.source_id', 'sourceId')
      .addSelect('COUNT(*)::int', 'total')
      .addSelect('COUNT(*) FILTER (WHERE c.active)::int', 'active')
      .where('c.source_id = ANY(:ids)', { ids })
      .andWhere('c.deleted = false')
      .groupBy('c.source_id')
      .getRawMany<{ sourceId: string, total: number, active: number }>()

    return new Map(rows.map(item => [item.sourceId, {
      total: Number(item.total),
      active: Number(item.active),
    }]))
  }

  /**
   * 统计字段的唯一维护入口：重算行数与列数并写回 business_reference_data_source。
   *
   * 行数和列数是冗余字段，新增或删除行、追加、重导入等写入路径通过此方法更新统计。
   *
   * 传 manager 时复用调用方事务；否则自开事务。两种方式都会先对 business_reference_data_source 行加写锁，
   * 让同一基础数据表的计数重算串行化，避免并发下 count 与 update 交错（P2）。
   */
  async recountStats(sourceId: string, manager?: EntityManager) {
    const run = async (em: EntityManager) => {
      const source = await em.getRepository(ReferenceTableEntity)
        .createQueryBuilder('s')
        .setLock('pessimistic_write')
        .where('s.id = :sourceId', { sourceId })
        .getOne()
      if (!source)
        throw new NotFoundException('基础数据表不存在')

      const rowsRepo = em.getRepository(ReferenceRowEntity)
      const columnsRepo = em.getRepository(ReferenceColumnEntity)

      const [rowCount, columnCount] = await Promise.all([
        rowsRepo.count({ where: { sourceId, deleted: false } }),
        columnsRepo.count({ where: { sourceId, deleted: false } }),
      ])

      await em.update(ReferenceTableEntity, { id: sourceId }, { rowCount, columnCount })
      return { rowCount, columnCount }
    }

    return manager ? run(manager) : this.dataSource.transaction(run)
  }

  /** 全量对账：修复历史漂移（启动时跑一次，几十个基础数据表秒级完成） */
  async recountAllStats(): Promise<number> {
    const sources = await this.sources.find({ where: { deleted: false } })
    for (const source of sources)
      await this.recountStats(source.id)
    return sources.length
  }

  async onModuleInit() {
    try {
      const count = await this.recountAllStats()
      if (count)
        this.logger.log(`基础数据表统计字段已对账：${count} 个`)
    }
    catch (error) {
      this.logger.warn(`基础数据表统计对账失败：${(error as Error).message}`)
    }
  }
}
