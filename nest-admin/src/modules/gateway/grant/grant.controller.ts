import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { Roles } from '~/modules/auth/auth.constant'
import { AuthService } from '~/modules/auth/auth.service'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'

import {
  GrantEffectiveQueryDto,
  GrantQueryDto,
  GrantReplaceDto,
} from './grant.dto'
import { GrantService } from './grant.service'

/**
 * 模型授权（M7~M11）
 *
 * 权限码两段式（resource:action）与 quota:* 一致；
 * 挂在 GatewayModule 下，由 RouterModule 统一加 /api/gw 前缀。
 */
export const grantPermissions = definePermission('grant', {
  VIEW: 'view',
  MANAGE: 'manage',
} as const)

@ApiTags('Gateway - 模型授权')
@Controller('grants')
export class GrantController {
  constructor(
    private readonly grantService: GrantService,
    private readonly authService: AuthService,
  ) {}

  @Get('models')
  @ApiOperation({ summary: '授权配置的模型选项（仅返回 ID、名称、状态）' })
  @PermAny(grantPermissions.VIEW, grantPermissions.MANAGE)
  async models() {
    return this.grantService.modelOptions()
  }

  @Get()
  @ApiOperation({ summary: 'M9 授权台账查询' })
  @ApiResult({ type: Object })
  @Perm(grantPermissions.VIEW)
  async list(@Query() query: GrantQueryDto) {
    return this.grantService.list({
      page: query.page,
      pageSize: query.pageSize,
      subjectType: query.subject_type,
      subjectId: query.subject_id,
      modelId: query.model_id,
      activeOnly: query.active_only,
    })
  }

  @Post()
  @ApiOperation({ summary: 'M7 全量替换对象授权集' })
  @ApiResult({ type: Object })
  @Perm(grantPermissions.MANAGE)
  async replace(@Body() dto: GrantReplaceDto, @AuthUser('uid') uid: number) {
    return this.grantService.replace({
      subjectType: dto.subject_type,
      subjectId: dto.subject_id,
      items: dto.items,
      operatorId: uid,
    })
  }

  @Post(':id/revoke')
  @ApiOperation({ summary: 'M8 单条撤销' })
  @ApiResult({ type: Object })
  @Perm(grantPermissions.MANAGE)
  async revoke(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason?: string },
    @AuthUser('uid') uid: number,
  ) {
    return this.grantService.revoke(id, uid, body?.reason)
  }

  @Get('effective')
  @ApiOperation({ summary: 'M10 用户有效授权集（Key 表单数据源；不传 user_id 查本人）' })
  @ApiResult({ type: Object })
  async effective(
    @Query() query: GrantEffectiveQueryDto,
    @AuthUser('uid') uid: number,
    @AuthUser('roles') roles: string[],
  ) {
    const target = query.user_id ?? uid
    // 查他人时强制 grant:view（管理员直通）
    if (target !== uid) {
      const isAdmin = (roles || []).includes(Roles.ADMIN)
      if (!isAdmin) {
        // getPermissionsCache 未命中返回空数组而非 null，须按长度回退查库，
        // 否则权限缓存缺失（如缓存刚被清理）时拥有权限的用户会被误判 403
        let allPermissions = await this.authService.getPermissionsCache(uid)
        if (!allPermissions?.length)
          allPermissions = await this.authService.getPermissions(uid)
        if (!allPermissions?.includes(grantPermissions.VIEW))
          throw new BusinessException(ErrorEnum.NO_PERMISSION)
      }
    }
    return this.grantService.effective(target)
  }

  @Get('converge/status')
  @ApiOperation({ summary: 'M11 收敛进度（待收敛用户数 / 最近执行时间）' })
  @ApiResult({ type: Object })
  @Perm(grantPermissions.VIEW)
  async convergeStatus() {
    return this.grantService.convergeStatus()
  }
}
