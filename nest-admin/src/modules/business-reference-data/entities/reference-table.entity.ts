import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/**
 * 基础数据表（台账）主表。
 *
 * 全平台共享的当前数据及最近一次整表导入信息。
 */
@Entity({ name: 'business_reference_data_source' })
@Index('uk_business_reference_data_source_name', ['name'], { unique: true, where: '"deleted" = false' })
export class ReferenceTableEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar', length: 100 })
  name: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  @Column({ type: 'varchar', length: 10, array: true, default: () => `'{}'` })
  tags: string[]

  @Column({ name: 'row_count', type: 'integer', default: 0 })
  rowCount: number

  @Column({ name: 'next_row_ord', type: 'integer', default: 0 })
  nextRowOrd: number

  @Column({ name: 'column_count', type: 'integer', default: 0 })
  columnCount: number

  @Column({ name: 'file_name', type: 'varchar', length: 400, default: '' })
  fileName: string

  @Column({ name: 'file_size', type: 'integer', default: 0 })
  fileSize: number

  @Column({ name: 'file_mime', type: 'varchar', length: 120, default: '' })
  fileMime: string

  @Column({ name: 'object_key', type: 'varchar', length: 1024, default: '' })
  objectKey: string

  @Column({ name: 'checksum', type: 'varchar', length: 64, default: '' })
  checksum: string

  @Column({ name: 'imported_at', type: 'timestamptz', nullable: true })
  importedAt: Date | null

  /** 导入锁：非空且未超时表示正在导入，期间拒绝编辑 */
  @Column({ name: 'import_lock_at', type: 'timestamptz', nullable: true })
  importLockAt: Date | null

  @Column({ name: 'create_by', type: 'integer', default: 0 })
  createBy: number

  @Column({ name: 'update_by', type: 'integer', default: 0 })
  updateBy: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date

  /** 软删除：管理侧与 AI 查询过滤 */
  @Column({ type: 'boolean', default: false })
  deleted: boolean
}
