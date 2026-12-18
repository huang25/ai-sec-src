import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

export const GW_AUDIT_CATEGORIES = ['channel', 'model', 'key', 'authorization', 'quota', 'account'] as const

export class GatewayAuditQueryDto extends PagerDto {
  @ApiPropertyOptional({ enum: GW_AUDIT_CATEGORIES })
  @IsOptional()
  @IsIn(GW_AUDIT_CATEGORIES)
  category?: typeof GW_AUDIT_CATEGORIES[number]

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  action?: string

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  operator_id?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  target_user_id?: number

  @ApiPropertyOptional({ description: '按操作人名称模糊搜索' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  operator_name?: string

  @ApiPropertyOptional({ description: '按被操作员工名称模糊搜索' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  target_user_name?: string

  @ApiPropertyOptional({ description: '搜索对象名称、操作人、被操作人、摘要和原因' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  keyword?: string

  @ApiPropertyOptional({ description: '起始 Unix 时间戳（秒）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  start_timestamp?: number

  @ApiPropertyOptional({ description: '结束 Unix 时间戳（秒）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  end_timestamp?: number
}
