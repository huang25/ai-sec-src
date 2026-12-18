import { Column, Entity } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 药房药单识别记录。
 *
 * 台账定位：run_id 唯一关联 platform.pi_runs（执行明细在 PI 体系），本表
 * 存业务视角的原图引用与结果快照（防运行数据按保留策略回收后丢失结果）。
 * 状态由查询时对 pi_runs 懒回填（succeeded 后写入 result/item_count）。
 */
@Entity({ name: 'pharmacy_prescriptions' })
export class PrescriptionEntity extends CommonEntity {
  @Column({ name: 'run_id', type: 'uuid' })
  runId: string

  @Column({ name: 'resource_id', type: 'uuid' })
  resourceId: string

  @Column({ name: 'object_key', type: 'varchar', length: 1024 })
  objectKey: string

  @Column({ name: 'file_name', type: 'varchar', length: 400, default: '' })
  fileName: string

  /** running / succeeded / failed / cancelled */
  @Column({ type: 'varchar', length: 20, default: 'running' })
  status: string

  @Column({ name: 'item_count', type: 'smallint', nullable: true })
  itemCount: number | null

  @Column({ type: 'jsonb', nullable: true })
  result: Record<string, unknown> | null

  @Column({ type: 'text', nullable: true })
  error: string | null

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number
}
