import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  ValidateNested,
} from 'class-validator'

export class FilePermissionItemDto {
  @ApiProperty({ description: '角色ID' })
  @IsInt()
  roleId: number

  @ApiProperty({ description: '查看' })
  @IsBoolean()
  canRead: boolean

  @ApiProperty({ description: '编辑' })
  @IsBoolean()
  canUpdate: boolean

  @ApiProperty({ description: '删除' })
  @IsBoolean()
  canDelete: boolean

  @ApiProperty({ description: '移动' })
  @IsBoolean()
  canMove: boolean
}

export class QueryFilePermissionDto {
  /** 根目录传空字符串，目录以 / 结尾，文件为完整相对路径 */
  @ApiProperty({ description: '文件或目录相对路径，目录以 / 结尾，根目录为空字符串' })
  @IsString()
  path: string

  @ApiProperty({ description: '对象类型', enum: ['file', 'dir'] })
  @IsIn(['file', 'dir'])
  type: string
}

export class SaveFilePermissionDto extends QueryFilePermissionDto {
  @ApiProperty({ description: '角色权限列表', type: [FilePermissionItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilePermissionItemDto)
  items: FilePermissionItemDto[]
}

/** 批量授权的单个目标：每个目标携带自己的完整权限列表（不同目标的原始权限可能不同） */
export class BatchFilePermissionTargetDto extends QueryFilePermissionDto {
  @ApiProperty({ description: '角色权限列表', type: [FilePermissionItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilePermissionItemDto)
  items: FilePermissionItemDto[]
}

export class BatchSaveFilePermissionDto {
  @ApiProperty({ description: '批量目标列表', type: [BatchFilePermissionTargetDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => BatchFilePermissionTargetDto)
  targets: BatchFilePermissionTargetDto[]
}

/** 批量查询用的目标（不带权限列表） */
export class FilePermissionTargetDto extends QueryFilePermissionDto {}

export class BatchQueryFilePermissionDto {
  @ApiProperty({ description: '批量目标列表', type: [FilePermissionTargetDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => FilePermissionTargetDto)
  targets: FilePermissionTargetDto[]
}

/** 批量查询结果：顺序与请求的 targets 一致 */
export class FilePermissionGroupDto extends FilePermissionTargetDto {
  @ApiProperty({ description: '角色权限列表', type: [FilePermissionItemDto] })
  items: FilePermissionItemDto[]
}

/** 查询当前登录用户对一组路径的有效权限 */
export class EffectivePermissionQueryDto {
  @ApiProperty({ description: '文件/目录相对路径列表', type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  paths: string[]
}

export class EffectivePermissionItemDto {
  @ApiProperty({ description: '文件或目录相对路径' })
  path: string

  @ApiProperty({ description: '查看' })
  canRead: boolean

  @ApiProperty({ description: '编辑' })
  canUpdate: boolean

  @ApiProperty({ description: '删除' })
  canDelete: boolean

  @ApiProperty({ description: '移动' })
  canMove: boolean
}
