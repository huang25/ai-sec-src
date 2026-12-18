import { CacheInterceptor, CacheKey, CacheTTL } from '@nestjs/cache-manager'
import {
  Controller,
  Get,
  Query,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { TEAM_FILE_MANAGE_PERMISSION } from '~/constants/oss.constant'
import { Perm } from '~/modules/auth/decorators/permission.decorator'

import {
  FileRankingItem,
  MemberStatResult,
  OverviewOperationItem,
  OverviewSpaceInfo,
  StatQueryDto,
  TypeStatResult,
  ViewBehaviorInfo,
  ViewTrendResult,
} from './overview.dto'
import { NetDiskOverviewService } from './overview.service'

@ApiTags('NetDiskOverview - 团队概览模块')
@Controller('overview')
@Perm(TEAM_FILE_MANAGE_PERMISSION)
export class NetDiskOverviewController {
  constructor(private overviewService: NetDiskOverviewService) {}

  @Get('desc')
  @CacheKey('netdisk_overview_desc')
  @CacheTTL(60)
  @UseInterceptors(CacheInterceptor)
  @ApiOperation({ summary: '获取网盘空间数据统计' })
  @ApiOkResponse({ type: OverviewSpaceInfo })
  async space(): Promise<OverviewSpaceInfo> {
    const [space, count, flow, hit] = await Promise.all([
      this.overviewService.getSpace(),
      this.overviewService.getCount(),
      this.overviewService.getFlow(),
      this.overviewService.getHit(),
    ])

    return {
      fileSize: count.datas[0] ?? 0,
      flowSize: flow.datas[0] ?? 0,
      hitSize: hit.datas[0] ?? 0,
      spaceSize: space.datas[0] ?? 0,
      flowTrend: flow,
      sizeTrend: space,
    }
  }

  @Get('behavior')
  @ApiOperation({ summary: '所选日期浏览/上传/下载汇总（不传日期为今日）' })
  @ApiOkResponse({ type: ViewBehaviorInfo })
  async behavior(@Query() dto: StatQueryDto): Promise<ViewBehaviorInfo> {
    return this.overviewService.getViewBehavior({ start: dto.start, end: dto.end })
  }

  @Get('view-trend')
  @ApiOperation({ summary: '所选日期的浏览趋势（按天）' })
  @ApiOkResponse({ type: ViewTrendResult })
  async viewTrend(@Query() dto: StatQueryDto): Promise<ViewTrendResult> {
    return this.overviewService.getViewTrend({ start: dto.start, end: dto.end })
  }

  @Get('file-ranking')
  @ApiOperation({ summary: '所选日期的文件访问排行（前 5）' })
  @ApiOkResponse({ type: [FileRankingItem] })
  async fileRanking(@Query() dto: StatQueryDto): Promise<FileRankingItem[]> {
    return this.overviewService.getFileRanking({ start: dto.start, end: dto.end, limit: 5 })
  }

  @Get('member-stats')
  @ApiOperation({ summary: '成员使用统计（分页 + 搜索）' })
  @ApiOkResponse({ type: MemberStatResult })
  async memberStats(@Query() dto: StatQueryDto): Promise<MemberStatResult> {
    return this.overviewService.getMemberStats(dto)
  }

  @Get('type-stats')
  @ApiOperation({ summary: '文件类型统计（分页 + 搜索）' })
  @ApiOkResponse({ type: TypeStatResult })
  async typeStats(@Query() dto: StatQueryDto): Promise<TypeStatResult> {
    return this.overviewService.getTypeStats(dto)
  }

  @Get('operations')
  @ApiOperation({ summary: '查询全团队文件操作记录，仅限团队文件管理者' })
  @ApiResult({ type: [OverviewOperationItem], isPage: true })
  async operations(@Query() dto: StatQueryDto) {
    return this.overviewService.getOperations(dto)
  }
}
