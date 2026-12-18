import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * MCP 使用记录（功能清单 P2）
 *
 * 仅记录调用元信息（时间、动作、结果），不含请求/响应内容。
 */
@Entity({ name: 'mcp_usage_logs' })
@Index('idx_mcp_usage_logs_user_id', ['userId'])
export class McpUsageLogEntity extends CommonEntity {
  @ApiProperty({ description: '归属平台用户 id' })
  @Column({ type: 'int', name: 'user_id' })
  userId: number

  /** 调用动作（如 connect、tool_call） */
  @ApiProperty({ description: '调用动作' })
  @Column({ type: 'varchar', length: 64 })
  action: string

  /** success | failed */
  @ApiProperty({ description: '结果：success|failed' })
  @Column({ type: 'varchar', length: 32 })
  result: 'success' | 'failed'

  /** 简要结果描述（不含请求/响应内容） */
  @ApiProperty({ description: '简要结果描述', required: false })
  @Column({ type: 'varchar', length: 255, nullable: true })
  detail: string
}
