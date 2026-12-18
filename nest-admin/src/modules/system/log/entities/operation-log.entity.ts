import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 平台操作日志（详设 V0.3 第 8 章）
 *
 * 记录管理员/用户在 B 端管理平台的关键操作，以及业务执行服务（pi 工作流）
 * 提交的任务关键事件。通过统一的 operator_id、target_id、task_id 实现全流程追溯。
 *
 * 安全要求：完整密钥、登录口令、认证请求头不得进入日志；敏感字段写入前脱敏。
 */
@Entity({ name: 'sys_operation_log' })
@Index('idx_op_log_operator', ['operatorId', 'createdAt'])
@Index('idx_op_log_module_action', ['module', 'action'])
@Index('idx_op_log_target', ['targetType', 'targetId'])
@Index('idx_op_log_created_at', ['createdAt'])
@Index('idx_op_log_task', ['taskId'])
@Index('idx_op_log_event_id', ['eventId'])
@Index('idx_op_log_source', ['source'])
export class OperationLogEntity extends CommonEntity {
  @ApiProperty({ description: '日志来源：platform（平台操作）/ business（业务事件上报）/ system（系统自动）', default: 'platform' })
  @Column({ length: 20, default: 'platform' })
  source: string

  @ApiProperty({ description: '操作者用户 ID（sys_user.id）' })
  @Column({ type: 'int', name: 'operator_id' })
  operatorId: number

  @ApiProperty({ description: '操作者用户名快照', required: false })
  @Column({ length: 100, name: 'operator_name', nullable: true })
  operatorName: string

  @ApiProperty({ description: '业务所属用户 ID（管理员代操作时记录被操作用户）', required: false })
  @Column({ type: 'int', name: 'target_user_id', nullable: true })
  targetUserId: number

  @ApiProperty({ description: '业务所属用户名快照', required: false })
  @Column({ length: 100, name: 'target_user_name', nullable: true })
  targetUserName: string

  @ApiProperty({ description: '操作模块：user/role/auth/file/channel/model/quota/business/tag/workflow/mcp/key' })
  @Column({ length: 50 })
  module: string

  @ApiProperty({ description: '操作动作：create/update/delete/enable/disable/grant/revoke/publish/adjust/login/logout/mkdir/upload/copy/cut/confirm/approve/reject/submit/complete/fail/cancel' })
  @Column({ length: 50 })
  action: string

  @ApiProperty({ description: '操作对象类型：user/role/file/account/model/channel/task/key/tag/workflow/connection', required: false })
  @Column({ length: 50, name: 'target_type', nullable: true })
  targetType: string

  @ApiProperty({ description: '操作对象 ID（字符串兼容不同类型主键，批量操作用逗号拼接）', required: false })
  @Column({ length: 128, name: 'target_id', nullable: true })
  targetId: string

  @ApiProperty({ description: '操作对象名称快照', required: false })
  @Column({ length: 200, name: 'target_name', nullable: true })
  targetName: string

  @ApiProperty({ description: '变更摘要（脱敏后的操作描述）', required: false })
  @Column({ length: 500, nullable: true })
  summary: string

  @ApiProperty({ description: '变更详情（变更前/后关键字段，脱敏后存储）', required: false })
  @Column({ type: 'jsonb', nullable: true })
  detail: Record<string, any>

  @ApiProperty({ description: '操作结果：success/failed', default: 'success' })
  @Column({ length: 20, default: 'success' })
  result: string

  @ApiProperty({ description: '失败原因（result=failed 时记录）', required: false })
  @Column({ type: 'text', name: 'error_msg', nullable: true })
  errorMsg: string

  @ApiProperty({ description: '操作 IP', required: false })
  @Column({ length: 50, nullable: true })
  ip: string

  @ApiProperty({ description: 'User-Agent', required: false })
  @Column({ length: 500, nullable: true })
  ua: string

  @ApiProperty({ description: '请求标识（用于关联同一请求链路）', required: false })
  @Column({ length: 64, name: 'request_id', nullable: true })
  requestId: string

  @ApiProperty({ description: '事件唯一标识（上报方提供，用于业务事件幂等去重，需求 B-R-86）', required: false })
  @Column({ length: 64, name: 'event_id', nullable: true })
  eventId: string

  @ApiProperty({ description: '关联任务标识（业务执行事件提交时填写）', required: false })
  @Column({ length: 64, name: 'task_id', nullable: true })
  taskId: string
}
