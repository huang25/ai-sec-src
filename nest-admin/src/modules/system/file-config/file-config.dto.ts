import { ApiProperty } from '@nestjs/swagger'
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

/** 文件地址配置全量更新入参；未传字段沿用当前值 */
export class UpdateFileConfigDto {
  @ApiProperty({ description: '对外访问 path 前缀，如 /files', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  pathPrefix?: string

  @ApiProperty({ description: '文件访问域名，可带协议与端口', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  accessDomain?: string | null

  @ApiProperty({ description: '文件访问端口', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  accessPort?: number | null

  @ApiProperty({ description: '存储根路径（桶名）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  storageRoot?: string

  @ApiProperty({ description: '对外访问完整基础 URL', required: false })
  @IsOptional()
  @IsUrl({ require_protocol: true, require_tld: false })
  @MaxLength(500)
  publicBaseUrl?: string | null

  @ApiProperty({ description: 'CDN 加速地址（完整基础 URL）', required: false })
  @IsOptional()
  @IsUrl({ require_protocol: true, require_tld: false })
  @MaxLength(500)
  cdnBaseUrl?: string | null
}

export class PreviewFileUrlDto {
  @ApiProperty({ description: '对象 key，默认使用 netdisk/', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  key?: string

  @ApiProperty({ description: '是否使用 CDN 地址', required: false })
  @IsOptional()
  @IsBoolean()
  useCdn?: boolean
}
