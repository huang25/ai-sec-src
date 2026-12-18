import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator'
import { isEmpty } from 'lodash'

import { NETDISK_HANDLE_MAX_ITEM } from '~/constants/oss.constant'

@ValidatorConstraint({ name: 'IsLegalNameExpression', async: false })
export class IsLegalNameExpression implements ValidatorConstraintInterface {
  validate(value: string, args: ValidationArguments) {
    try {
      if (isEmpty(value))
        throw new Error('dir name is empty')

      if (value.includes('/'))
        throw new Error('dir name not allow /')

      return true
    }
    catch (e) {
      return false
    }
  }

  defaultMessage(_args: ValidationArguments) {
    // here you can provide default error message if validation failed
    return 'file or dir name invalid'
  }
}

export class FileOpItem {
  @ApiProperty({ description: '文件类型', enum: ['file', 'dir'] })
  @IsString()
  @Matches(/(^file$)|(^dir$)/)
  type: string

  @ApiProperty({ description: '文件名称' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  name: string
}

export class GetFileListDto {
  @ApiProperty({ description: '分页标识' })
  @IsOptional()
  @IsString()
  marker: string

  @ApiProperty({ description: '当前路径' })
  @IsString()
  path: string

  @ApiPropertyOptional({ description: '搜索关键字' })
  @Validate(IsLegalNameExpression)
  @ValidateIf(o => !isEmpty(o.key))
  @IsString()
  key: string
}

export class GetRecentFilesDto {
  @ApiPropertyOptional({ description: '搜索关键字（匹配文件路径/名称）' })
  @IsOptional()
  @IsString()
  key?: string

  @ApiPropertyOptional({ description: '返回条数，默认 5，最大 20' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(20)
  limit?: number
}

export class MKDirDto {
  @ApiProperty({ description: '文件夹名称' })
  @IsNotEmpty()
  @IsString()
  @Validate(IsLegalNameExpression)
  dirName: string

  @ApiProperty({ description: '所属路径' })
  @IsString()
  path: string
}

export class RenameDto {
  @ApiProperty({ description: '文件类型' })
  @IsString()
  @Matches(/(^file$)|(^dir$)/)
  type: string

  @ApiProperty({ description: '更改的名称' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  toName: string

  @ApiProperty({ description: '原来的名称' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  name: string

  @ApiProperty({ description: '路径' })
  @IsString()
  path: string
}

export class FileInfoDto {
  @ApiProperty({ description: '文件名' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  name: string

  @ApiProperty({ description: '文件所在路径' })
  @IsString()
  path: string

  @ApiPropertyOptional({ description: '仅预览下载链接，不记录下载行为' })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === true || value === 'true')
  preview?: boolean
}

export class DeleteDto {
  @ApiProperty({ description: '需要操作的文件或文件夹', type: [FileOpItem] })
  @Type(() => FileOpItem)
  @ArrayMaxSize(NETDISK_HANDLE_MAX_ITEM)
  @ValidateNested({ each: true })
  files: FileOpItem[]

  @ApiProperty({ description: '所在目录' })
  @IsString()
  path: string
}

export class MarkFileDto {
  @ApiProperty({ description: '文件名' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  name: string

  @ApiProperty({ description: '文件所在路径' })
  @IsString()
  path: string

  @ApiProperty({ description: '备注信息' })
  @IsString()
  mark: string
}

export class SaveFileContentDto extends FileInfoDto {
  @ApiProperty({ description: '文件文本内容（UTF-8）' })
  @IsString()
  content: string
}

export class DownloadBatchItem {
  @ApiProperty({ description: '文件名' })
  @IsString()
  @IsNotEmpty()
  @Validate(IsLegalNameExpression)
  name: string

  @ApiProperty({ description: '文件所在路径' })
  @IsString()
  path: string
}

export class DownloadBatchDto {
  @ApiProperty({ description: '需要打包下载的文件列表', type: [DownloadBatchItem] })
  @Type(() => DownloadBatchItem)
  @ArrayMaxSize(NETDISK_HANDLE_MAX_ITEM)
  @ValidateNested({ each: true })
  items: DownloadBatchItem[]
}

export class FileOpDto {
  @ApiProperty({ description: '需要操作的文件或文件夹', type: [FileOpItem] })
  @Type(() => FileOpItem)
  @ArrayMaxSize(NETDISK_HANDLE_MAX_ITEM)
  @ValidateNested({ each: true })
  files: FileOpItem[]

  @ApiProperty({ description: '操作前的目录' })
  @IsString()
  originPath: string

  @ApiProperty({ description: '操作后的目录' })
  @IsString()
  toPath: string
}
