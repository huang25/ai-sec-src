import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/**
 * 数据行归属于业务基础数据表。
 *
 * cells 以表内列序号（column.ord）的十进制字符串为键，值为字符串。
 * manualColumns 记录被人工改过的列，用于展示与统计（不再参与导入冲突保留）。
 */
@Entity({ name: 'business_reference_data_row' })
@Index('idx_business_reference_data_row_source_ord', ['sourceId', 'ord'], { unique: true })
// 按基础数据表过滤（统计行数、按源对账、按源查历史行）走这条部分索引，避免全表扫描
@Index('idx_business_reference_data_row_source_live', ['sourceId'], { where: '"deleted" = false' })
export class ReferenceRowEntity {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })
  id: string

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string

  @Column({ type: 'integer', default: 0 })
  ord: number

  @Column({ type: 'jsonb', default: () => `'{}'` })
  cells: Record<string, string>

  /** file 导入 / manual 手工新增 */
  @Column({ type: 'varchar', length: 8, default: 'file' })
  origin: string

  @Column({ name: 'manual_columns', type: 'varchar', length: 64, array: true, default: () => `'{}'` })
  manualColumns: string[]

  @Column({ name: 'create_by', type: 'integer', default: 0 })
  createBy: number

  @Column({ name: 'update_by', type: 'integer', default: 0 })
  updateBy: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date

  /** 软删除：管理侧与 AI 查询一律过滤 */
  @Column({ type: 'boolean', default: false })
  deleted: boolean
}
