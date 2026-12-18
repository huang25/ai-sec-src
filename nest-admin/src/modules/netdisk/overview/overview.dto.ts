import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString } from 'class-validator'

export class SpaceInfo {
  @ApiProperty({ description: '当月的X号', type: [Number] })
  times: number[]

  @ApiProperty({ description: '对应天数的容量, byte单位', type: [Number] })
  datas: number[]
}

export class CountInfo {
  @ApiProperty({ description: '当月的X号', type: [Number] })
  times: number[]

  @ApiProperty({ description: '对应天数的文件数量', type: [Number] })
  datas: number[]
}

export class FlowInfo {
  @ApiProperty({ description: '当月的X号', type: [Number] })
  times: number[]

  @ApiProperty({ description: '对应天数的耗费流量', type: [Number] })
  datas: number[]
}

export class HitInfo {
  @ApiProperty({ description: '当月的X号', type: [Number] })
  times: number[]

  @ApiProperty({ description: '对应天数的Get请求次数', type: [Number] })
  datas: number[]
}

export class OverviewSpaceInfo {
  @ApiProperty({ description: '当前使用容量' })
  spaceSize: number

  @ApiProperty({ description: '当前文件数量' })
  fileSize: number

  @ApiProperty({ description: '当天使用流量' })
  flowSize: number

  @ApiProperty({ description: '当天请求次数' })
  hitSize: number

  @ApiProperty({ description: '流量趋势，从当月1号开始计算', type: FlowInfo })
  flowTrend: FlowInfo

  @ApiProperty({ description: '容量趋势，从当月1号开始计算', type: SpaceInfo })
  sizeTrend: SpaceInfo
}

/** 今日行为汇总（浏览/上传/下载） */
export class ViewBehaviorInfo {
  @ApiProperty({ description: '今日浏览次数' })
  viewCount: number

  @ApiProperty({ description: '今日浏览用户数' })
  viewUsers: number

  @ApiProperty({ description: '今日上传次数' })
  uploadCount: number

  @ApiProperty({ description: '今日下载次数' })
  downloadCount: number
}

export class ViewTrendItem {
  @ApiProperty({ description: '日期 YYYY-MM-DD' })
  date: string

  @ApiProperty({ description: '浏览次数' })
  count: number
}

export class ViewTrendResult {
  @ApiProperty({ description: '按天浏览趋势', type: [ViewTrendItem] })
  items: ViewTrendItem[]
}

export class FileRankingItem {
  @ApiProperty({ description: '文件名' })
  name: string

  @ApiProperty({ description: '浏览次数' })
  count: number
}

export class MemberStatItem {
  @ApiProperty({ description: '成员' })
  operatorName: string

  @ApiProperty({ description: '上传次数' })
  upload: number

  @ApiProperty({ description: '下载次数' })
  download: number

  @ApiProperty({ description: '浏览次数' })
  view: number

  @ApiProperty({ description: '操作总数' })
  total: number
}

export class MemberStatResult {
  @ApiProperty({ type: [MemberStatItem] })
  items: MemberStatItem[]

  @ApiProperty({ description: '成员总数' })
  total: number

  @ApiProperty({ description: '页码' })
  page: number

  @ApiProperty({ description: '每页数量' })
  pageSize: number
}

export class TypeStatItem {
  @ApiProperty({ description: '文件类型（扩展名，空表示无扩展名）' })
  type: string

  @ApiProperty({ description: '文件数量' })
  count: number

  @ApiProperty({ description: '占用空间（byte）' })
  size: string
}

export class TypeStatResult {
  @ApiProperty({ type: [TypeStatItem] })
  items: TypeStatItem[]

  @ApiProperty({ description: '类型总数' })
  total: number

  @ApiProperty({ description: '页码' })
  page: number

  @ApiProperty({ description: '每页数量' })
  pageSize: number
}

/** 统计类查询：分页 + 关键字 */
export class StatQueryDto {
  @ApiPropertyOptional({ description: '页码', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  page?: number

  @ApiPropertyOptional({ description: '每页数量', default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  pageSize?: number

  @ApiPropertyOptional({ description: '搜索关键字（成员名/文件类型）' })
  @IsOptional()
  @IsString()
  keyword?: string

  @ApiPropertyOptional({ description: '起始日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  start?: string

  @ApiPropertyOptional({ description: '结束日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  end?: string
}

/** 团队概览只展示文件行为，不暴露系统日志详情及其他模块记录。 */
export class OverviewOperationItem {
  @ApiProperty({ description: '记录标识' })
  id: number

  @ApiProperty({ description: '操作时间' })
  createdAt: Date

  @ApiProperty({ description: '操作人名称', required: false })
  operatorName: string

  @ApiProperty({ description: '操作动作' })
  action: string

  @ApiProperty({ description: '文件或目录名称', required: false })
  targetName: string
}
