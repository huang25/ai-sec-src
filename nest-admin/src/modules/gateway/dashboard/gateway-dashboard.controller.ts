import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Roles } from '~/modules/auth/auth.constant'
import { AuthService } from '~/modules/auth/auth.service'
import { AllowAnon } from '~/modules/auth/decorators/allow-anon.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'

import { GatewayDashboardDto } from './gateway-dashboard.dto'
import { GatewayDashboardService } from './gateway-dashboard.service'

@ApiTags('Gateway - 数据概览')
@Controller('dashboard')
export class GatewayDashboardController {
  constructor(private readonly service: GatewayDashboardService, private readonly auth: AuthService) {}

  @Get('overview')
  @AllowAnon()
  @ApiOperation({ summary: '数据概览真实统计；本人或具备组织日志权限的管理员' })
  async overview(@Query() dto: GatewayDashboardDto, @AuthUser('uid') uid: number, @AuthUser('roles') roles: string[]) {
    let canViewOrg = (roles || []).includes(Roles.ADMIN)
    if (!canViewOrg) {
      let permissions = await this.auth.getPermissionsCache(uid)
      if (!permissions?.length)
        permissions = await this.auth.getPermissions(uid)
      canViewOrg = !!permissions?.includes('gw:conv:manage')
    }
    return this.service.overview(dto, uid, canViewOrg)
  }
}
