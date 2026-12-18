import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'

import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'

import { ReviewIdDto, ReviewListResult, ReviewQueryDto, ReviewRejectDto } from './netdisk-review.dto'
import { reviewPermissions } from './netdisk-review.permissions'
import { NetdiskReviewService } from './netdisk-review.service'

/**
 * 文件审核：普通用户仅查看本人提交，审核管理者可处理全部记录。
 */
@ApiTags('NetDiskReview - 文件审核')
@Controller('review')
@PermAny(reviewPermissions.LIST, reviewPermissions.MANAGE)
export class NetdiskReviewController {
  constructor(private readonly reviewService: NetdiskReviewService) {}

  @Get('list')
  @ApiOperation({ summary: '分页获取文件审核记录' })
  @ApiOkResponse({ type: ReviewListResult })
  async list(
    @Query() dto: ReviewQueryDto,
    @AuthUser() user: IAuthUser,
  ): Promise<ReviewListResult> {
    return this.reviewService.list(dto, user)
  }

  @Get('pending-count')
  @ApiOperation({ summary: '获取待审核文件数量' })
  async pendingCount(@AuthUser() user: IAuthUser): Promise<{ count: number }> {
    return { count: await this.reviewService.pendingCount(user) }
  }

  @Get(':id/preview')
  @ApiOperation({ summary: '只读预览本人提交或审核管理范围内的文件，不授予团队目录权限' })
  async preview(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.reviewService.preview(id, user)
  }

  @Post('approve')
  @Perm(reviewPermissions.MANAGE)
  @ApiOperation({ summary: '审核通过，文件进入团队文件' })
  async approve(@Body() dto: ReviewIdDto, @AuthUser() user: IAuthUser): Promise<void> {
    await this.reviewService.approve(dto.id, user)
  }

  @Post('reject')
  @Perm(reviewPermissions.MANAGE)
  @ApiOperation({ summary: '驳回审核，删除暂存文件' })
  async reject(@Body() dto: ReviewRejectDto, @AuthUser() user: IAuthUser): Promise<void> {
    await this.reviewService.reject(dto.id, dto.remark, user)
  }
}
