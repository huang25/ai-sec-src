import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator'

export class ReviewQueryDto {
  @ApiPropertyOptional({
    description: '审核状态，all 表示全部',
    enum: ['pending', 'approved', 'rejected', 'all'],
    default: 'pending',
  })
  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected', 'all'])
  status?: string

  @ApiPropertyOptional({ description: '页码', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  page?: number

  @ApiPropertyOptional({ description: '每页数量', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  pageSize?: number

  @ApiPropertyOptional({ description: '关键字（文件名 / 上传人）' })
  @IsOptional()
  @IsString()
  keyword?: string

  @ApiPropertyOptional({ description: '上传起始日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  start?: string

  @ApiPropertyOptional({ description: '上传结束日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  end?: string
}

export class ReviewIdDto {
  @ApiProperty({ description: '审核记录ID' })
  @Type(() => Number)
  @IsInt()
  id: number
}

export class ReviewRejectDto extends ReviewIdDto {
  @ApiPropertyOptional({ description: '驳回理由' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  remark?: string
}

export class ReviewItem {
  @ApiProperty({ description: '审核记录ID' })
  id: number

  @ApiProperty({ description: '文件名称' })
  name: string

  @ApiProperty({ description: '目标目录' })
  targetPath: string

  @ApiProperty({ description: '文件大小（byte）' })
  size?: string

  @ApiProperty({ description: 'mime-type' })
  mimeType?: string

  @ApiProperty({ description: '上传人用户ID' })
  uploaderId: number

  @ApiProperty({ description: '上传人用户名' })
  uploaderName?: string

  @ApiProperty({ description: '上传人角色' })
  uploaderRole?: string

  @ApiProperty({ description: '审核人用户名' })
  reviewerName?: string

  @ApiProperty({ description: '审核状态', enum: ['pending', 'approved', 'rejected'] })
  status: string

  @ApiProperty({ description: '审核意见' })
  remark?: string

  @ApiProperty({ description: '提交时间' })
  createdAt: Date

  @ApiProperty({ description: '审核时间' })
  reviewedAt?: Date
}

export class ReviewListResult {
  @ApiProperty({ description: '列表', type: [ReviewItem] })
  items: ReviewItem[]

  @ApiProperty({ description: '总数' })
  total: number

  @ApiProperty({ description: '页码' })
  page: number

  @ApiProperty({ description: '每页数量' })
  pageSize: number
}
