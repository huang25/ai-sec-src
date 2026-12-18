import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 课程测评操作日志台账。
 *
 * 记录关键操作：上传课程/编辑信息/删除课程/启动测评/批量测评/
 * 失败重试/导出报告/删除规则/新增规则。
 * 由操作日志按钮授权查看；非课程管理者仅查看本人操作。
 */
@Entity({ name: 'teaching_operation_logs' })
@Index('idx_teaching_oplog_creator', ['createdBy', 'createdAt'])
export class TeachingOperationLogEntity extends CommonEntity {
  /** 操作类型 */
  @Column({ type: 'varchar', length: 40 })
  type: string

  /** 操作者用户 ID */
  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  /** 操作者名称快照 */
  @Column({ name: 'actor_name', type: 'varchar', length: 50, default: '' })
  actorName: string

  /** 操作结果：success / failed */
  @Column({ type: 'varchar', length: 20, default: 'success' })
  result: string

  /** 操作范围：course / rule */
  @Column({ type: 'varchar', length: 20, default: 'course' })
  scope: string

  /** 操作目标名称 */
  @Column({ type: 'varchar', length: 200, default: '' })
  name: string

  /** 操作目标 ID */
  @Column({ name: 'target_id', type: 'varchar', length: 40, nullable: true })
  targetId: string | null

  /** 操作目标数组（批量操作时多个目标） */
  @Column({ type: 'jsonb', default: [] })
  targets: Array<{ id: number | string, name: string }>

  /** 操作详情（失败原因等） */
  @Column({ type: 'text', nullable: true })
  detail: string | null
}
