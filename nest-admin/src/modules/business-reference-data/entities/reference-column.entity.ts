import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/**
 * 列定义：挂在基础数据表上，id 永久稳定。
 *
 * 重新导入按表头（含别名）匹配，命中则沿用 id，因此下游字段映射不会因
 * 换了一份文件而整体失效；文件里消失的列只置 present=false，不删数据。
 */
@Entity({ name: 'business_reference_data_column' })
@Index('uk_business_reference_data_column_label', ['sourceId', 'labelKey'], { unique: true, where: '"deleted" = false' })
@Index('uk_business_reference_data_column_ord', ['sourceId', 'ord'], { unique: true })
export class ReferenceColumnEntity {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })
  id: string

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string

  @Column({ type: 'varchar', length: 120 })
  label: string

  /** 归一化表头（去空白、全角转半角、大写），用于稳定匹配 */
  @Column({ name: 'label_key', type: 'varchar', length: 120 })
  labelKey: string

  /** 历史表头别名（改过名或重复表头时记录） */
  @Column({ type: 'varchar', length: 120, array: true, default: () => `'{}'` })
  aliases: string[]

  /** 表内从 0 开始的存储序号，删除、隐藏和重导入均保留。 */
  @Column({ type: 'integer', default: 0 })
  ord: number

  /** 有效列：影响页面展示、导出与 AI 可读字段 */
  @Column({ type: 'boolean', default: true })
  active: boolean

  /** 当前表文件中是否仍存在该列 */
  @Column({ type: 'boolean', default: true })
  present: boolean

  @Column({ name: 'create_by', type: 'integer', default: 0 })
  createBy: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date

  @Column({ type: 'boolean', default: false })
  deleted: boolean
}
