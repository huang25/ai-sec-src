import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { GatewayAuditQueryDto } from './gateway-audit.dto'
import { GatewayAuditService } from './gateway-audit.service'

export const gatewayAuditPermissions = definePermission('gw:audit', { VIEW: 'view' } as const)

@ApiTags('Gateway - 管理审计日志')
@Controller('audit-logs')
export class GatewayAuditController {
  constructor(private readonly auditService: GatewayAuditService) {}

  @Get('export')
  @ApiOperation({ summary: '导出模型网关管理审计，最多 5000 条' })
  @Perm(gatewayAuditPermissions.VIEW)
  async export(@Query() dto: GatewayAuditQueryDto) {
    return this.auditService.export(dto)
  }

  @Get()
  @ApiOperation({ summary: '模型网关管理变更审计列表' })
  @Perm(gatewayAuditPermissions.VIEW)
  async list(@Query() dto: GatewayAuditQueryDto) {
    return this.auditService.list(dto)
  }

  @Get(':id')
  @ApiOperation({ summary: '模型网关管理变更审计详情' })
  @Perm(gatewayAuditPermissions.VIEW)
  async detail(@Param('id', ParseIntPipe) id: number) {
    return this.auditService.detail(id)
  }
}
