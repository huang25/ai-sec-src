import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/**
 * 标签字典：基础数据表保存标签时 upsert 并累加使用次数，
 * 前端据此做"历史标签点击即输入"的联想（最近使用 + 高频 + 前缀匹配）。
 */
@Entity({ name: 'business_reference_data_tag' })
@Index('uk_business_reference_data_tag', ['tag'], { unique: true })
export class ReferenceTagEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ type: 'varchar', length: 10 })
  tag: string

  @Column({ name: 'usage_count', type: 'integer', default: 0 })
  usageCount: number

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null

  /** active 可选 / disabled 不再出现在联想中（已打标签的基础数据表不变） */
  @Column({ type: 'varchar', length: 12, default: 'active' })
  status: string

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date
}
