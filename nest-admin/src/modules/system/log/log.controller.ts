import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Pagination } from '~/helper/paginate/pagination'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import { InternalServiceGuard } from '~/modules/auth/guards/internal-service.guard'

import {
  BusinessEventDto,
  CaptchaLogQueryDto,
  LoginLogQueryDto,
  OperationLogQueryDto,
  TaskLogQueryDto,
} from './dto/log.dto'
import { CaptchaLogEntity } from './entities/captcha-log.entity'
import { OperationLogEntity } from './entities/operation-log.entity'
import { TaskLogEntity } from './entities/task-log.entity'
import { LoginLogInfo, OperationLogInfo } from './models/log.model'
import { CaptchaLogService } from './services/captcha-log.service'
import { LoginLogService } from './services/login-log.service'
import { OperationLogService } from './services/operation-log.service'
import { TaskLogService } from './services/task-log.service'

export const permissions = definePermission('system:log', {
  TaskList: 'task:list',
  LogList: 'login:list',
  CaptchaList: 'captcha:list',
  OperationList: 'operation:list',
  OperationExport: 'operation:export',
} as const)

@ApiSecurityAuth()
@ApiTags('System - 日志模块')
@Controller('log')
export class LogController {
  constructor(
    private loginLogService: LoginLogService,
    private taskService: TaskLogService,
    private captchaLogService: CaptchaLogService,
    private operationLogService: OperationLogService,
  ) {}

  @Get('login/list')
  @ApiOperation({ summary: '查询登录日志列表' })
  @ApiResult({ type: [LoginLogInfo], isPage: true })
  @Perm(permissions.TaskList)
  async loginLogPage(
    @Query() dto: LoginLogQueryDto,
  ): Promise<Pagination<LoginLogInfo>> {
    return this.loginLogService.list(dto)
  }

  @Get('task/list')
  @ApiOperation({ summary: '查询任务日志列表' })
  @ApiResult({ type: [TaskLogEntity], isPage: true })
  @Perm(permissions.LogList)
  async taskList(@Query() dto: TaskLogQueryDto) {
    return this.taskService.list(dto)
  }

  @Get('captcha/list')
  @ApiOperation({ summary: '查询验证码日志列表' })
  @ApiResult({ type: [CaptchaLogEntity], isPage: true })
  @Perm(permissions.CaptchaList)
  async captchaList(
    @Query() dto: CaptchaLogQueryDto,
  ): Promise<Pagination<CaptchaLogEntity>> {
    return this.captchaLogService.paginate(dto)
  }

  @Get('operation/list')
  @ApiOperation({ summary: '查询操作日志列表' })
  @ApiResult({ type: [OperationLogInfo], isPage: true })
  @Perm(permissions.OperationList)
  async operationList(
    @Query() dto: OperationLogQueryDto,
    @AuthUser() user: IAuthUser,
  ): Promise<Pagination<OperationLogEntity>> {
    // 统一入口，按身份自动过滤数据范围：
    //   - 管理员（admin 角色）→ 返回全部记录
    //   - 审计人员（isAuditor=1）→ 返回授权部门下用户的记录
    //   - 普通用户 → 仅返回本人记录
    return this.operationLogService.list(dto, user)
  }

  @Get('operation/detail/:id')
  @ApiOperation({ summary: '查询操作日志详情' })
  @ApiResult({ type: OperationLogInfo })
  @Perm(permissions.OperationList)
  async operationDetail(@Param('id', new ParseIntPipe()) id: number): Promise<OperationLogEntity> {
    return this.operationLogService.findOne(id)
  }

  @Get('operation/export')
  @ApiOperation({ summary: '导出操作日志（全量数据，前端生成 Excel）' })
  @ApiResult({ type: [OperationLogInfo] })
  @Perm(permissions.OperationExport)
  async operationExport(
    @Query() dto: OperationLogQueryDto,
    @AuthUser() user: IAuthUser,
  ) {
    // 导出需独立 system:log:operation:export 权限（需求 12.4）
    // 导出结果受相同数据范围限制（需求 8.2）
    // 时间范围已由 DTO 校验限制在 31 天内，全量分页拉取后返回 JSON
    const items = await this.operationLogService.exportData(dto, user)

    // 记录导出操作本身到操作日志（需求 12.3 采集点：LOG_EXPORT）
    await this.operationLogService.create({
      operatorId: user.uid,
      module: 'log',
      action: 'export',
      targetType: 'operation_log',
      summary: `导出操作日志 ${items.length} 条`,
      result: 'success',
    })

    return {
      items,
      total: items.length,
      exportedAt: new Date().toISOString(),
    }
  }

  @Post('operation/event')
  @ApiOperation({ summary: '接收业务执行关键事件（pi 工作流提交）' })
  @Public()
  @UseGuards(InternalServiceGuard)
  async receiveBusinessEvent(@Body() dto: BusinessEventDto): Promise<void> {
    // 鉴权：InternalServiceGuard 校验 X-Internal-Token 预共享密钥（需求 B-AC-15）
    // 幂等：Service 层按 (request_id, action, object_id) 三元组去重（需求 B-R-86）
    await this.operationLogService.recordBusinessEvent(dto)
  }
}
