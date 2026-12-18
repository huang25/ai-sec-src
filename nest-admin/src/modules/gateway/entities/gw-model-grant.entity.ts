import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 模型授权台账（详设 3.4-3 / 决策 3）
 *
 * 授权事实存平台；调用期强制拦截由 Token model_limits 承担（收敛任务回写）。
 */
@Entity({ name: 'gw_model_grants' })
@Index('uq_gw_grants_active', ['subjectType', 'subjectId', 'modelId'], {
  unique: true,
  where: `status = 'active'`,
})
export class GwModelGrantEntity extends CommonEntity {
  /** USER|ROLE */
  @ApiProperty({ description: '授权对象类型：USER|ROLE' })
  @Column({ name: 'subject_type', length: 16 })
  subjectType: 'USER' | 'ROLE'

  @ApiProperty({ description: '授权对象 id（平台用户/角色 id）' })
  @Column({ type: 'int', name: 'subject_id' })
  subjectId: number

  @ApiProperty({ description: '模型 id（gw_models.id）' })
  @Column({ type: 'int', name: 'model_id' })
  modelId: number

  @ApiProperty({ description: '授权操作人（平台用户 id）' })
  @Column({ type: 'int', name: 'granted_by' })
  grantedBy: number

  @ApiProperty({ description: '备注', required: false })
  @Column({ nullable: true, type: 'text' })
  note: string

  @ApiProperty({ description: '过期时间', required: false })
  @Column({ name: 'expires_at', nullable: true, type: 'timestamptz' })
  expiresAt: Date

  /** active|revoked|expired */
  @ApiProperty({ description: '状态：active|revoked|expired' })
  @Column({ default: 'active' })
  status: 'active' | 'revoked' | 'expired'
}
