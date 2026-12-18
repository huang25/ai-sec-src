import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

/** 账户列表查询（Q3 管理口径） */
export class GwAccountListDto extends PagerDto {
  @ApiPropertyOptional({ description: '平台用户名/昵称模糊搜索' })
  @IsOptional()
  @IsString()
  keyword: string

  @ApiPropertyOptional({ description: '初始化状态：pending|initialized|failed' })
  @IsOptional()
  @IsIn(['pending', 'initialized', 'failed'])
  init_status: 'pending' | 'initialized' | 'failed'
}

/** 员工模型与额度聚合查询。 */
export class GwEmployeeListDto extends PagerDto {
  @ApiPropertyOptional({ description: '员工、邮箱或部门关键字' })
  @IsOptional()
  @IsString()
  keyword?: string

  @ApiPropertyOptional({ description: '员工状态：all|enabled|disabled' })
  @IsOptional()
  @IsIn(['all', 'enabled', 'disabled'])
  status?: 'all' | 'enabled' | 'disabled'
}

/** 额度调整（Q4） */
export class QuotaAdjustDto {
  @ApiProperty({ description: '调整模式：add 增量 / subtract 减量 / override 绝对值', enum: ['add', 'subtract', 'override'] })
  @IsIn(['add', 'subtract', 'override'])
  mode: 'add' | 'subtract' | 'override'

  @ApiProperty({ description: '数值（原始 quota 整数，500000=1 元，人民币计价）' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  value: number

  @ApiProperty({ description: '调整原因（审计留痕）' })
  @IsString()
  @IsNotEmpty()
  reason: string
}

/** 调整流水查询（Q5） */
export class QuotaJournalDto extends PagerDto {
  @ApiPropertyOptional({ description: '时间范围起点（ISO/时间戳）' })
  @IsOptional()
  @IsString()
  start: string

  @ApiPropertyOptional({ description: '时间范围终点' })
  @IsOptional()
  @IsString()
  end: string
}

export class QuotaBatchAdjustDto {
  @ApiProperty({ type: [Number], description: '员工用户 ID' })
  @Type(() => Number)
  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  user_ids: number[]

  @ApiProperty({ enum: ['add', 'subtract', 'override'] })
  @IsIn(['add', 'subtract', 'override'])
  mode: 'add' | 'subtract' | 'override'

  @ApiProperty({ description: '人民币元' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount_yuan: number

  @ApiProperty({ description: '调整原因' })
  @IsString()
  @IsNotEmpty()
  reason: string
}
