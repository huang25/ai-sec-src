import { ApiProperty } from '@nestjs/swagger'

import { PagerDto } from '~/common/dto/pager.dto'

/** 查看状态响应 */
export class McpCredentialStatusDto {
  @ApiProperty({ description: 'MCP 服务地址' })
  mcpServiceUrl: string

  @ApiProperty({ description: '密钥状态：not_active|active|disabled' })
  status: 'not_active' | 'active' | 'disabled'

  @ApiProperty({ description: '脱敏指纹', required: false })
  fingerprint: string

  @ApiProperty({ description: '创建时间', required: false })
  createdAt: Date

  @ApiProperty({ description: '最近使用时间', required: false })
  lastUsedAt: Date

  @ApiProperty({ description: 'TeleAgent 配置示例（脱敏）', required: false })
  configExample: string
}

/** 开通/重置响应 */
export class McpCredentialResultDto {
  @ApiProperty({ description: 'MCP 服务地址' })
  mcpServiceUrl: string

  @ApiProperty({ description: '完整密钥（仅展示一次）' })
  secret: string

  @ApiProperty({ description: '脱敏指纹' })
  fingerprint: string

  @ApiProperty({ description: 'TeleAgent 配置示例（含完整密钥）' })
  configExample: string
}

/** 使用记录查询（分页） */
export class McpUsageLogQueryDto extends PagerDto {}
