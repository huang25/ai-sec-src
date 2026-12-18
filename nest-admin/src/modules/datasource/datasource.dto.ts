import { ApiHideProperty, ApiProperty, IntersectionType, PartialType } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator'

import { OperatorDto } from '~/common/dto/operator.dto'
import { PagerDto } from '~/common/dto/pager.dto'

/** 支持的数据库类型（与数据字典 datasource_type 的 value 保持一致；入参大小写不敏感，统一转小写存储） */
export const DB_TYPES = ['mysql', 'postgres', 'oracle', 'dm'] as const

export class DatasourceDto extends OperatorDto {
  @ApiProperty({ description: '编码，全局唯一', example: 'local-workbench' })
  @Matches(/^[a-z][\w-]{1,63}$/i, { message: '编码必须以字母开头，仅含字母、数字、下划线或短横线，长度 2~64' })
  code: string

  @ApiProperty({ description: '名称' })
  @IsString()
  @Length(1, 128)
  name: string

  @ApiProperty({ description: '数据源类型（大小写不敏感，MySQL / PostgreSQL / Oracle / DM(达梦)）', enum: ['MySQL', 'PostgreSQL', 'Oracle', 'DM'] })
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsString()
  @IsIn(DB_TYPES, { message: '不支持的数据库类型' })
  type: string

  @ApiProperty({ description: 'JDBC 连接地址，如 jdbc:mysql://host:3306/dbname', example: 'jdbc:mysql://192.168.7.90:3306/mcp_workbench' })
  @IsString()
  @Length(1, 512)
  jdbcUrl: string

  @ApiProperty({ description: '用户名（应为目标库只读账号）' })
  @IsString()
  @Length(1, 128)
  username: string

  @ApiProperty({ description: '密码（后端加密保存，接口永不回显；创建可不填，编辑留空表示不修改）' })
  @IsOptional()
  @IsString()
  @Length(1, 256)
  password?: string

  @ApiProperty({ description: '读写模式：readonly / readwrite', enum: ['readonly', 'readwrite'], default: 'readonly' })
  @IsOptional()
  @IsIn(['readonly', 'readwrite'])
  accessMode?: string

  @ApiProperty({ description: '是否启用，默认 true', required: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean

  @ApiProperty({ description: '连接池上限', required: false, default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  poolMax?: number

  @ApiProperty({ description: '备注', required: false })
  @IsOptional()
  @IsString()
  @Length(0, 512)
  remark?: string
}

export class DatasourceUpdateDto extends PartialType(DatasourceDto) {
  @ApiHideProperty()
  @IsOptional()
  @IsString()
  @Length(1, 256)
  password?: string
}

export class DatasourceQueryDto extends IntersectionType(
  PagerDto,
  PartialType(DatasourceDto),
) {
  @ApiProperty({ description: '关键字：模糊匹配编码/名称', required: false })
  @IsOptional()
  @IsString()
  keyword?: string

  @ApiProperty({ description: '状态：active / disabled（内部过滤用）', enum: ['active', 'disabled'], required: false })
  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: string

  @ApiProperty({ description: '读写过滤：readonly / readwrite（内部过滤用）', required: false })
  @IsOptional()
  @IsIn(['readonly', 'readwrite'])
  readWrite?: string
}
