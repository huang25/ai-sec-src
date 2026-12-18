import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator'

import { IsUnique } from '~/shared/database/constraints/unique.constraint'

import { EnterpriseConfigSchemeEntity } from './enterprise-config-scheme.entity'
import { EnterpriseConfigDto } from './enterprise-config.dto'

export class CreateEnterpriseConfigSchemeDto {
  @ApiProperty({ description: '方案名称' })
  @IsUnique({ entity: EnterpriseConfigSchemeEntity, message: '方案名称已存在' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string

  @ApiProperty({ description: '方案配置', type: EnterpriseConfigDto })
  @ValidateNested()
  @Type(() => EnterpriseConfigDto)
  config: EnterpriseConfigDto
}

export class UpdateEnterpriseConfigSchemeDto {
  @ApiProperty({ description: '方案名称', required: false })
  @IsOptional()
  @IsUnique({ entity: EnterpriseConfigSchemeEntity, message: '方案名称已存在' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name?: string

  @ApiProperty({ description: '方案配置', type: EnterpriseConfigDto, required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => EnterpriseConfigDto)
  config?: EnterpriseConfigDto
}

export class EnterpriseConfigSchemeVo {
  @ApiProperty({ description: '方案 ID' })
  id: number

  @ApiProperty({ description: '方案名称' })
  name: string

  @ApiProperty({ description: '是否激活' })
  isActive: boolean

  @ApiProperty({ description: '是否内置默认方案' })
  isBuiltin: boolean

  @ApiProperty({ description: '方案配置', type: EnterpriseConfigDto })
  config: EnterpriseConfigDto

  @ApiProperty({ description: '创建时间' })
  createdAt: Date

  @ApiProperty({ description: '更新时间' })
  updatedAt: Date
}
