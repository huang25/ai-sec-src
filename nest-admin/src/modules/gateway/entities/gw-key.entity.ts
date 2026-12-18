import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

import { bigintToNumber } from '../lib/bigint.transformer'

/**
 * Key 台账（详设 3.4-4 / 决策 6）
 *
 * tokens 在 newapi 库直写，本表为平台侧台账；
 * 跨库无单事务 → 写序：先 tokens 后 gw_keys，失败补偿 + key-status-sync 对账兜底（F3 适配）。
 * 明文不留存：仅指纹（sk- 前4+后4）。
 */
@Entity({ name: 'gw_keys' })
@Index('uq_gw_keys_user_name', ['userId', 'name'], {
  unique: true,
  where: `status <> 'revoked'`,
})
export class GwKeyEntity extends CommonEntity {
  @ApiProperty({ description: '归属平台用户 id' })
  @Column({ type: 'int', name: 'user_id' })
  userId: number

  @ApiProperty({ description: 'new-api 用户 id' })
  @Column({ type: 'int', name: 'newapi_user_id' })
  newapiUserId: number

  @ApiProperty({ description: 'new-api tokens.id' })
  @Index({ unique: true })
  @Column({ type: 'int', name: 'newapi_token_id' })
  newapiTokenId: number

  @ApiProperty({ description: 'Key 名称' })
  @Column()
  name: string

  /** user|internal|systest（pi 内部 Token 不对用户可见） */
  @ApiProperty({ description: '场景：user|internal|systest' })
  @Column({ default: 'user' })
  scene: 'user' | 'internal' | 'systest'

  /**
   * 平台下发默认 Key（开户/授权到位自动创建）：
   * - 明文可随时查回（K10，仅默认 Key 特权）；不可删除（只能停用）；
   * - 同用户至多一把未撤销默认 Key（name 固定「默认密钥」，受 uq_gw_keys_user_name 约束双保险）。
   */
  @ApiProperty({ description: '是否平台下发的默认 Key' })
  @Column({ name: 'is_default', default: false })
  isDefault: boolean

  @ApiProperty({ description: '指纹：sk- 前4+后4' })
  @Column()
  fingerprint: string

  /** active|disabled|expired|exhausted|revoked */
  @ApiProperty({ description: '状态：active|disabled|expired|exhausted|revoked' })
  @Column({ default: 'active' })
  status: 'active' | 'disabled' | 'expired' | 'exhausted' | 'revoked'

  @ApiProperty({ description: 'remain_quota 快照（unlimited 时为空）', required: false })
  @Column({ name: 'quota_limit', nullable: true, type: 'bigint', transformer: bigintToNumber })
  quotaLimit: number

  @ApiProperty({ description: '是否不限量' })
  @Column({ name: 'unlimited', default: true })
  unlimited: boolean

  @ApiProperty({ description: '过期时间', required: false })
  @Column({ name: 'expired_at', nullable: true, type: 'timestamptz' })
  expiredAt: Date

  @ApiProperty({ description: 'IP 白名单（换行分隔）', required: false })
  @Column({ name: 'allow_ips', nullable: true, type: 'text' })
  allowIps: string

  /** model_limits 快照（逗号分隔的对外模型名） */
  @ApiProperty({ description: '模型白名单快照', required: false })
  @Column({ name: 'model_scope', nullable: true, type: 'text' })
  modelScope: string

  @ApiProperty({ description: '换发来源 Key id', required: false })
  @Column({ name: 'rotated_from', nullable: true, type: 'int' })
  rotatedFrom: number

  @ApiProperty({ description: '撤销时间', required: false })
  @Column({ name: 'revoked_at', nullable: true, type: 'timestamptz' })
  revokedAt: Date

  @ApiProperty({ description: '撤销操作人', required: false })
  @Column({ name: 'revoked_by', nullable: true, type: 'int' })
  revokedBy: number

  @ApiProperty({ description: '创建元信息', required: false })
  @Column({ name: 'create_meta', type: 'jsonb', default: '{}' })
  createMeta: Record<string, any>
}
