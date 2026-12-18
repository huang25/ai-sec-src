import { ApiHideProperty, ApiProperty, IntersectionType, PartialType } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator'

import { OperatorDto } from '~/common/dto/operator.dto'
import { PagerDto } from '~/common/dto/pager.dto'

export class CapabilityDto extends OperatorDto {
  @ApiProperty({ description: '能力编码，全局唯一，如 contract_month_sum' })
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, { message: '编码必须以小写字母开头，仅含小写字母、数字、下划线，长度 2~64' })
  code: string

  @ApiProperty({ description: '能力名称' })
  @IsString()
  @Length(1, 128)
  name: string

  @ApiProperty({ description: '能力描述（给模型看的工具描述，必填）' })
  @IsString()
  @Length(1, 1024)
  description: string

  @ApiProperty({ description: 'MCP 工具入参 JSON Schema（type=object；properties 的 key 对应 SQL 的 :name 参数且每项需 description；required 列必填；后端默认补 additionalProperties=false 并原样透传为 tools/list 的 inputSchema）', required: false, type: Object })
  @IsOptional()
  @IsObject()
  inputSchema?: Record<string, unknown>

  @ApiProperty({ description: '输出列白名单（作用于模型投影），不传 = 不过滤', required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  outputColumns?: string[]

  @ApiProperty({ description: '敏感列打码配置（返回内容中对命中列脱敏，如身份证、手机号）', required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  maskColumns?: string[]

  @ApiProperty({ description: '查询 SQL（必填，只读 SELECT，命名参数 :name 占位）' })
  @IsString()
  @IsNotEmpty()
  sqlText: string

  @ApiProperty({ description: '内部备注', required: false })
  @IsOptional()
  @IsString()
  @Length(0, 512)
  remark?: string
}

export class CapabilityCreateDto extends CapabilityDto {}

/** 全量设置能力授权角色：roleIds 即最终授权集合，未列出的角色将被取消授权 */
export class SetCapabilityRolesDto {
  @ApiProperty({ description: '角色 ID 列表（全量覆盖，传空数组表示取消全部授权）', type: [Number] })
  @IsArray()
  @IsInt({ each: true })
  roleIds: number[]
}

export class CapabilityUpdateDto extends PartialType(CapabilityDto) {
  @ApiProperty({ description: '状态：active / disabled', enum: ['active', 'disabled'], required: false })
  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: string
}

export class CapabilityQueryDto extends IntersectionType(
  PagerDto,
  PartialType(CapabilityDto),
) {
  @ApiHideProperty()
  @IsOptional()
  code?: string

  @ApiProperty({ description: '状态：active / disabled', enum: ['active', 'disabled'], required: false })
  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: string

  @ApiProperty({ description: '关键字：模糊匹配编码/名称', required: false })
  @IsOptional()
  @IsString()
  keyword?: string

  @ApiHideProperty()
  @Type(() => Number)
  @IsInt()
  @IsOptional()
  datasourceId?: number
}
