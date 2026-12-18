import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Roles } from '~/modules/auth/auth.constant'
import { AuthService } from '~/modules/auth/auth.service'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { ConversationLogListDto } from './conversation-log.dto'
import { ConversationLogService } from './conversation-log.service'

export const gwConversationLogPermissions = definePermission('gw:conv', {
  VIEW: 'view',
  MANAGE: 'manage',
} as const)

@ApiTags('Gateway - 模型网关·会话记录')
@Controller('conversation-logs')
export class ConversationLogController {
  constructor(
    private readonly conversationLogService: ConversationLogService,
    private readonly authService: AuthService,
  ) {}

  private async scope(uid: number, roles: string[]) {
    let canManage = (roles || []).includes(Roles.ADMIN)
    if (!canManage) {
      let permissions = await this.authService.getPermissionsCache(uid)
      if (!permissions?.length)
        permissions = await this.authService.getPermissions(uid)
      canManage = !!permissions?.includes(gwConversationLogPermissions.MANAGE)
    }
    return { uid, canManage }
  }

  @Get('export')
  @ApiOperation({ summary: '导出筛选日志（最多 5000 条，不含请求响应正文）' })
  @Perm(gwConversationLogPermissions.VIEW)
  async export(@Query() dto: ConversationLogListDto, @AuthUser('uid') uid: number, @AuthUser('roles') roles: string[]) {
    return this.conversationLogService.export(dto, await this.scope(uid, roles))
  }

  @Get()
  @ApiOperation({ summary: '调用记录列表（合并消费、错误和会话记录，按请求去重）' })
  @Perm(gwConversationLogPermissions.VIEW)
  async list(@Query() dto: ConversationLogListDto, @AuthUser('uid') uid: number, @AuthUser('roles') roles: string[]) {
    return await this.conversationLogService.list(dto, await this.scope(uid, roles))
  }

  @Get(':id')
  @ApiOperation({ summary: '会话记录详情（含请求/响应体）' })
  @Perm(gwConversationLogPermissions.VIEW)
  async detail(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') uid: number, @AuthUser('roles') roles: string[]) {
    return await this.conversationLogService.detail(id, await this.scope(uid, roles))
  }

  @Get('trace/:id')
  @ApiOperation({ summary: '会话 trace 时间线（按锚点记录聚合同会话轮次）' })
  @Perm(gwConversationLogPermissions.MANAGE)
  async trace(@Param('id', ParseIntPipe) id: number) {
    return await this.conversationLogService.trace(id)
  }
}
