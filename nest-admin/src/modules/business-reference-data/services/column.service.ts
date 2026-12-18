import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository, DataSource as TypeOrmDataSource } from 'typeorm'
import { CHANGE_ACTION } from '../business-reference-data.constant'

import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { normalizeKey } from '../lib/workbook'
import { writeTransaction } from '../lib/write-lease'
import { ReferenceTableService } from './reference-table.service'

@Injectable()
export class ReferenceColumnService {
  constructor(
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    private readonly dataSource: TypeOrmDataSource,
    private readonly sourceService: ReferenceTableService,
  ) {}

  /**
   * 列清单：有效列在前、无效列在后，组内仍按原始列序（ord）。
   *
   * 管理侧表格按此顺序渲染全部列；对外接口只取 active 的部分。
   */
  async list(sourceId: string) {
    const columns = await this.columns.find({ where: { sourceId, deleted: false }, order: { ord: 'ASC' } })
    const sorted = [...columns].sort((a, b) => {
      if (a.active === b.active)
        return a.ord - b.ord
      return a.active ? -1 : 1
    })
    return sorted.map(column => ({
      id: column.id,
      label: column.label,
      ord: column.ord,
      active: column.active,
      present: column.present,
    }))
  }

  /** 有效列开关与显示名调整；至少保留一列有效 */
  async updateColumn(sourceId: string, columnId: string, input: { active?: boolean, label?: string }, operatorId: number) {
    return this.sourceService.withWriteLock(sourceId, () => this.updateColumnLocked(sourceId, columnId, input, operatorId))
  }

  private async updateColumnLocked(sourceId: string, columnId: string, input: { active?: boolean, label?: string }, operatorId: number) {
    await this.sourceService.getOrFail(sourceId)
    const column = await this.getColumnOrFail(sourceId, columnId)
    const previousLabel = column.label

    if (input.active === false) {
      const activeCount = await this.columns.count({ where: { sourceId, active: true, deleted: false } })
      if (activeCount <= 1)
        throw new BadRequestException('至少保留一列有效')
      column.active = false
    }
    else if (input.active === true) {
      column.active = true
    }

    if (input.label !== undefined) {
      const label = String(input.label).trim()
      if (!label)
        throw new BadRequestException('列名不能为空')
      if (label.length > 120)
        throw new BadRequestException('列名不超过 120 字')
      const labelKey = normalizeKey(label)
      const duplicated = await this.columns.createQueryBuilder('c')
        .where('c.source_id = :sourceId', { sourceId })
        .andWhere('c.deleted = false')
        .andWhere('c.label_key = :labelKey', { labelKey })
        .andWhere('c.id <> :columnId', { columnId })
        .getExists()
      if (duplicated)
        throw new BadRequestException(`列名「${label}」已存在`)
      if (label !== column.label && !column.aliases.includes(column.label))
        column.aliases = [...column.aliases, column.label].slice(-10)
      column.label = label
      column.labelKey = labelKey
    }

    await writeTransaction(this.dataSource, manager => manager.getRepository(ReferenceColumnEntity).save(column))
    if (column.label !== previousLabel) {
      await this.sourceService.writeLog({
        sourceId,
        columnId,
        action: CHANGE_ACTION.COLUMN_UPDATE,
        before: { label: previousLabel },
        after: { label: column.label },
        operatorId,
      })
    }
    return this.list(sourceId)
  }

  /**
   * 批量切换有效列：一次请求提交多个开关，避免逐个请求触发接口限流。
   *
   * 校验与单个切换一致，至少保留一列有效。
   */
  async updateActiveBatch(sourceId: string, changes: Array<{ columnId: string, active: boolean }>) {
    return this.sourceService.withWriteLock(sourceId, () => this.updateActiveBatchLocked(sourceId, changes))
  }

  private async updateActiveBatchLocked(sourceId: string, changes: Array<{ columnId: string, active: boolean }>) {
    await this.sourceService.getOrFail(sourceId)

    const columns = await this.columns.find({ where: { sourceId, deleted: false } })
    const byId = new Map(columns.map(column => [column.id, column]))
    const next = new Map(columns.map(column => [column.id, column.active]))

    for (const change of changes) {
      if (!byId.has(change.columnId))
        throw new BadRequestException('存在无效的列标识，请刷新后重试')
      next.set(change.columnId, !!change.active)
    }

    if (![...next.values()].some(Boolean))
      throw new BadRequestException('至少保留一列有效')

    const changed = columns.filter(column => column.active !== next.get(column.id))
    if (!changed.length)
      return this.list(sourceId)

    for (const column of changed)
      column.active = next.get(column.id) as boolean
    await writeTransaction(this.dataSource, manager => manager.getRepository(ReferenceColumnEntity).save(changed))

    return this.list(sourceId)
  }

  private async getColumnOrFail(sourceId: string, columnId: string) {
    const column = await this.columns.findOne({ where: { id: columnId, sourceId } })
    if (!column || column.deleted)
      throw new NotFoundException('列不存在')
    return column
  }
}
