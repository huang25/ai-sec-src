import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

/**
 * 会话记录查询 DTO（代理 new-api /api/conversation_log/ 列表）
 *
 * 平台侧额外支持 platform_user_id（平台用户 id → 自动映射 new-api user_id）；
 * 其余维度与 new-api ConversationLogFilter 一一对应透传。
 */
export class ConversationLogListDto extends PagerDto {
  @IsOptional()
  @IsIn(['self', 'org'])
  scope?: 'self' | 'org'

  @ApiPropertyOptional({ description: '调用结果', enum: ['success', 'failure', 'unknown'] })
  @IsOptional()
  @IsIn(['success', 'failure', 'unknown'])
  result?: 'success' | 'failure' | 'unknown'

  @ApiPropertyOptional({ description: '平台用户 id（映射为 new-api user_id 过滤）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  platform_user_id: number

  @ApiPropertyOptional({ description: '平台用户名或昵称（模糊匹配）' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  platform_username?: string

  @ApiPropertyOptional({ description: '请求 id（request_id）' })
  @IsOptional()
  @IsString()
  request_id: string

  @ApiPropertyOptional({ description: '会话 id（conversation_id）' })
  @IsOptional()
  @IsString()
  conversation_id: string

  @ApiPropertyOptional({ description: 'new-api 用户 id（直接过滤，一般用 platform_user_id）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id: number

  @ApiPropertyOptional({ description: '模型名' })
  @IsOptional()
  @IsString()
  model_name: string

  @ApiPropertyOptional({ description: 'Token 名' })
  @IsOptional()
  @IsString()
  token_name: string

  @ApiPropertyOptional({ description: '是否流式' })
  @IsOptional()
  @Transform(({ obj }) => {
    // 隐式 Boolean 转换先于 @Transform；从原始 query 读取，避免 'false' 被转成 true。
    const raw = obj.is_stream
    if (raw === 'true' || raw === '1')
      return true
    if (raw === 'false' || raw === '0')
      return false
    return raw
  })
  @IsBoolean()
  is_stream: boolean

  @ApiPropertyOptional({ description: '起始时间戳（秒）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  start_timestamp: number

  @ApiPropertyOptional({ description: '结束时间戳（秒）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  end_timestamp: number
}
