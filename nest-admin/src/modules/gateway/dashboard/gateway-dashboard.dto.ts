import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsIn, IsOptional } from 'class-validator'

export class GatewayDashboardDto {
  @ApiPropertyOptional({ description: '起始自然日，按 UTC+08:00 统计；不传日期则统计全部' })
  @IsOptional()
  @IsDateString({ strict: true })
  start?: string

  @ApiPropertyOptional({ description: '结束自然日，包含当日' })
  @IsOptional()
  @IsDateString({ strict: true })
  end?: string

  @ApiPropertyOptional({ enum: ['self', 'org'], default: 'self' })
  @IsOptional()
  @IsIn(['self', 'org'])
  scope?: 'self' | 'org'
}
