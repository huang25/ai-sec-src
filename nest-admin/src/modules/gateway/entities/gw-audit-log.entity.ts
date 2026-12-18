import { ApiProperty } from '@nestjs/swagger'
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/** Append-only audit trail for model gateway configuration and access changes. */
@Entity({ name: 'gw_audit_logs' })
@Index('idx_gw_audit_created_at', ['createdAt'])
@Index('idx_gw_audit_operator_time', ['operatorId', 'createdAt'])
@Index('idx_gw_audit_category_action', ['category', 'action'])
@Index('idx_gw_audit_target', ['targetType', 'targetId'])
@Index('idx_gw_audit_target_user_time', ['targetUserId', 'createdAt'])
export class GwAuditLogEntity {
  @PrimaryGeneratedColumn()
  id: number

  @ApiProperty({ description: '操作人用户 id，0 表示系统联动' })
  @Column({ type: 'int', name: 'operator_id', default: 0 })
  operatorId: number

  @ApiProperty({ description: '操作人名称快照' })
  @Column({ length: 100, name: 'operator_name' })
  operatorName: string

  @ApiProperty({ description: '操作来源：user/system' })
  @Column({ length: 16, default: 'user' })
  source: 'user' | 'system'

  @ApiProperty({ description: '审计分类：channel/model/key/authorization/quota/account' })
  @Column({ length: 32 })
  category: string

  @ApiProperty({ description: '动作：create/update/delete/enable/disable/rotate/revoke/replace/adjust/init' })
  @Column({ length: 32 })
  action: string

  @ApiProperty({ description: '对象类型' })
  @Column({ length: 32, name: 'target_type' })
  targetType: string

  @ApiProperty({ description: '对象 id' })
  @Column({ length: 128, name: 'target_id' })
  targetId: string

  @ApiProperty({ description: '对象名称快照' })
  @Column({ length: 200, name: 'target_name' })
  targetName: string

  @ApiProperty({ description: '被操作平台用户 id' })
  @Column({ type: 'int', name: 'target_user_id', nullable: true })
  targetUserId: number | null

  @ApiProperty({ description: '被操作用户名称快照' })
  @Column({ length: 100, name: 'target_user_name', nullable: true })
  targetUserName: string | null

  @ApiProperty({ description: '变更摘要' })
  @Column({ length: 500 })
  summary: string

  @ApiProperty({ description: '操作原因或备注' })
  @Column({ type: 'text', nullable: true })
  reason: string | null

  @ApiProperty({ description: '脱敏后的变更前快照' })
  @Column({ type: 'jsonb', name: 'before_data', nullable: true })
  beforeData: Record<string, unknown> | null

  @ApiProperty({ description: '脱敏后的变更后快照' })
  @Column({ type: 'jsonb', name: 'after_data', nullable: true })
  afterData: Record<string, unknown> | null

  @ApiProperty({ description: '来源 IP' })
  @Column({ length: 50, nullable: true })
  ip: string | null

  @ApiProperty({ description: 'User-Agent' })
  @Column({ length: 500, name: 'user_agent', nullable: true })
  userAgent: string | null

  @ApiProperty({ description: '请求标识' })
  @Column({ length: 64, name: 'request_id', nullable: true })
  requestId: string | null

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date
}
