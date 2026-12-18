import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * 变更日志：记录导入、重导入、列改名、单元格修改、删除和恢复等操作。
 *
 * 既用于审计，也是"哪些列被人工改过"的追溯依据。
 */
@Entity({ name: 'business_reference_data_change_log' })
@Index('idx_business_reference_data_change_source', ['sourceId', 'createdAt'])
export class ReferenceChangeLogEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string

  @Column({ name: 'row_id', type: 'varchar', length: 36, nullable: true })
  rowId: string | null

  @Column({ name: 'column_id', type: 'varchar', length: 36, nullable: true })
  columnId: string | null

  @Column({ type: 'varchar', length: 32 })
  action: string

  @Column({ type: 'jsonb', nullable: true })
  before: Record<string, unknown> | null

  @Column({ type: 'jsonb', nullable: true })
  after: Record<string, unknown> | null

  @Column({ name: 'operator_id', type: 'integer', default: 0 })
  operatorId: number

  @Column({ name: 'operator_name', type: 'varchar', length: 64, default: '' })
  operatorName: string

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date
}
