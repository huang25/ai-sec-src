import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

/**
 * 模型目录 DTO（v3：渠道驱动 + 人民币计价）
 *
 * 目录条目随渠道配置自动同步（新增渠道/更新渠道时 syncFromChannel），
 * 平台侧唯一的管理动作是修改计价方式（updatePrice，人民币元/百万 tokens）。
 */

/** 模型计价快照（人民币口径，元/百万 tokens，同步 new-api tiered billing_expr） */
export class ModelPriceDto {
  @ApiProperty({ description: '输入计价（人民币元/百万 tokens）' })
  @IsNumber()
  @Min(0)
  input_yuan: number

  @ApiPropertyOptional({ description: '输出计价（人民币元/百万 tokens，默认同输入）' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  output_yuan: number

  @ApiPropertyOptional({ description: '计费模式（tiered/ratio）' })
  @IsOptional()
  @IsString()
  mode: string

  @ApiPropertyOptional({ description: 'tiered 表达式（写回 new-api billing_expr）' })
  @IsOptional()
  @IsString()
  expr: string

  @ApiPropertyOptional({ description: '同步时间（UTC ISO）' })
  @IsOptional()
  @IsString()
  synced_at: string
}

/** 计价更新（目录唯一管理动作，人民币元/百万 tokens） */
export class ModelPriceUpdateDto {
  @ApiPropertyOptional({ description: '读取价格时的版本，防止覆盖其他管理员的修改' })
  @IsOptional()
  @IsString()
  expected_version?: string

  @ApiProperty({ description: '输入计价（人民币元/百万 tokens）' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  input_yuan: number

  @ApiPropertyOptional({ description: '输出计价（人民币元/百万 tokens，默认同输入）' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  output_yuan: number
}

/** 模型列表（M1） */
export class ModelListDto extends PagerDto {
  @ApiPropertyOptional({ description: '模型名模糊搜索' })
  @IsOptional()
  @IsString()
  display_name: string

  @ApiPropertyOptional({ description: '渠道 id 筛选' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  channel_id: number

  @ApiPropertyOptional({ description: '状态筛选（目录条目恒 enabled，保留兼容）', enum: ['enabled', 'disabled'] })
  @IsOptional()
  @IsIn(['enabled', 'disabled'])
  status: 'enabled' | 'disabled'

  @ApiPropertyOptional({ description: '厂商筛选' })
  @IsOptional()
  @IsString()
  vendor: string
}
