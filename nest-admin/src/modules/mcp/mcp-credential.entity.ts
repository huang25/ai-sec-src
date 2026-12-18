import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * MCP 访问密钥（详设 V0.3 第 3.3 / 4.4 节）
 *
 * 每用户一份，任一时刻最多一把有效密钥。
 * 明文密钥仅在开通/重置时返回一次，不落库；
 * 库中只存 secret_hash（SHA-256）用于验证，fingerprint 用于页面脱敏展示。
 */
@Entity({ name: 'mcp_credentials' })
@Index('uq_mcp_credentials_user_id', ['userId'], { unique: true })
export class McpCredentialEntity extends CommonEntity {
  @ApiProperty({ description: '归属平台用户 id' })
  @Column({ type: 'int', name: 'user_id' })
  userId: number

  /** 密钥的 SHA-256 哈希（用于验证，不存明文） */
  @Column({ name: 'secret_hash', type: 'varchar', length: 128 })
  secretHash: string

  /** 脱敏指纹（前 4 + 后 4 字符） */
  @Column({ type: 'varchar', length: 32 })
  fingerprint: string

  /** active | disabled */
  @ApiProperty({ description: '状态：active|disabled' })
  @Column({ default: 'active' })
  status: 'active' | 'disabled'

  /** 最近使用时间 */
  @ApiProperty({ description: '最近使用时间', required: false })
  @Column({ name: 'last_used_at', nullable: true, type: 'timestamptz' })
  lastUsedAt: Date

  /** 密钥版本号（每次重置 +1，用于并发控制） */
  @ApiProperty({ description: '密钥版本号' })
  @Column({ name: 'version', type: 'int', default: 1 })
  version: number
}
