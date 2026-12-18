import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 模型账户映射（详设 3.4-1 / 决策 1）
 *
 * 平台用户（sys_user）↔ new-api 用户（模型账户）的映射台账。
 * 列名 user_id 恒指平台用户 id，newapi_user_id 恒指 new-api 账户 id。
 */
@Entity({ name: 'gw_accounts' })
@Index('idx_gw_accounts_status', ['initStatus'])
export class GwAccountEntity extends CommonEntity {
  @ApiProperty({ description: '平台用户 id（sys_user.id）' })
  @Index({ unique: true })
  @Column({ type: 'int' })
  userId: number

  @ApiProperty({ description: 'new-api 用户 id（users.id）' })
  @Index({ unique: true })
  @Column({ type: 'int', name: 'newapi_user_id' })
  newapiUserId: number

  @ApiProperty({ description: 'new-api 用户名，固定 plat-{userId}' })
  @Column({ name: 'newapi_username' })
  newapiUsername: string

  @ApiProperty({ description: '平台用户名快照', required: false })
  @Column({ nullable: true })
  username: string

  @ApiProperty({ description: '平台用户昵称快照', required: false })
  @Column({ name: 'display_name', nullable: true })
  displayName: string

  @ApiProperty({ description: '分组，统一 default（决策 4）' })
  @Column({ name: 'group_name', default: 'default' })
  groupName: string

  /** pending|initialized|failed */
  @ApiProperty({ description: '初始化状态：pending|initialized|failed' })
  @Column({ name: 'init_status', default: 'pending' })
  initStatus: 'pending' | 'initialized' | 'failed'

  @ApiProperty({ description: '初始化失败原因', required: false })
  @Column({ name: 'init_error', nullable: true, type: 'text' })
  initError: string

  @ApiProperty({ description: '初始化完成时间', required: false })
  @Column({ name: 'init_at', nullable: true, type: 'timestamptz' })
  initAt: Date

  @ApiProperty({ description: 'pi 内部 Token（tokens.id，决策 7）', required: false })
  @Column({ name: 'internal_token_id', nullable: true, type: 'int' })
  internalTokenId: number

  /** new-api 用户状态快照：1 启用 / 2 禁用 */
  @ApiProperty({ description: 'new-api 用户状态快照：1启用 2禁用' })
  @Column({ name: 'na_status', type: 'smallint', default: 1 })
  naStatus: number
}
