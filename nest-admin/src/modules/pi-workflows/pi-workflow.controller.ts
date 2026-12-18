import type { PiRunJob } from './pi-workflow.service'
import { BadRequestException, Body, Controller, Get, Header, Headers, Param, Post, Query, Sse, UseGuards } from '@nestjs/common'
import { RouteConfig } from '@nestjs/platform-fastify'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import { Bypass } from '~/common/decorators/bypass.decorator'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import { piEventStream } from './pi-event-stream'
import { PiResourceService } from './pi-resource.service'
import { PiRunStatus } from './pi-run.entity'
import { PiRuntimeGuard } from './pi-runtime.guard'
import { PiStreamGuard } from './pi-stream.guard'
import { PiToolProxyService } from './pi-tool-proxy.service'
import { ClaimPiRunDto, CreatePiWorkflowDto, HeartbeatPiRunDto, PiMaintenanceResultDto, PiRecoveryDataActionDto, PiRunActionDto, PiToolCallDto, RegisterPiResourceDto, RuntimeArtifactDto, RuntimeEventDto, SubmitPiRunDto } from './pi-workflow.dto'
import { PiWorkflowService } from './pi-workflow.service'

export const piWorkflowPermissions = definePermission('pi-workflow', ['manage', 'run', 'view', 'run:manage'] as const)

@ApiTags('PI Workflows')
@Controller('pi-workflows')
export class PiWorkflowController {
  constructor(
    private readonly service: PiWorkflowService,
    private readonly resources: PiResourceService,
    private readonly toolProxy: PiToolProxyService,
  ) {}

  @Post('resources/netdisk')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  registerResource(@Body() dto: RegisterPiResourceDto, @AuthUser('uid') userId: number) {
    return this.resources.register(dto.object_key, userId)
  }

  @Post('resources/repository-snapshots')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  registerRepository(@Body() dto: RegisterPiResourceDto, @AuthUser('uid') userId: number) {
    return this.resources.register(dto.object_key, userId, 'repository-snapshot')
  }

  @Post('definitions')
  @ApiSecurityAuth()
  @Perm(piWorkflowPermissions.MANAGE)
  @ApiOperation({ summary: '发布不可变工作流版本' })
  publish(@Body() dto: CreatePiWorkflowDto, @AuthUser('uid') userId: number) {
    return this.service.publishWorkflow(dto, userId)
  }

  @Get('definitions')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  workflows(
    @AuthUser('uid') userId: number,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('keyword') keyword?: string,
  ) {
    // 无 page 时保持全量数组，兼容只需要名称列表的调用方。
    if (page === undefined)
      return this.service.workflows(userId)
    return this.service.workflows(userId, Number(page), Number(pageSize) || 10, keyword)
  }

  @Post('runs')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  submit(@Body() dto: SubmitPiRunDto, @AuthUser('uid') userId: number) {
    return this.service.submit(dto, userId)
  }

  @Get('runs')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  list(@AuthUser('uid') userId: number, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.service.listRuns(userId, Math.max(1, Number(page) || 1), Math.max(1, Number(pageSize) || 20))
  }

  @Get('runs/:id')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  get(@Param('id') id: string, @AuthUser('uid') userId: number) {
    return this.service.getRun(id, userId)
  }

  @Post('runs/:id/cancel')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  cancel(@Param('id') id: string, @AuthUser('uid') userId: number) {
    return this.service.cancel(id, userId)
  }

  @Post('runs/:id/resume')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  resume(@Param('id') id: string, @Body() dto: PiRunActionDto, @AuthUser('uid') userId: number) {
    return this.service.resume(id, userId, dto.request_id)
  }

  @Get('runs/:id/artifacts')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  listArtifacts(@Param('id') id: string, @AuthUser('uid') userId: number) {
    return this.service.listArtifacts(id, userId)
  }

  @Post('runs/:id/rerun')
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  rerun(@Param('id') id: string, @Body() dto: PiRunActionDto, @AuthUser('uid') userId: number) {
    return this.service.rerun(id, userId, dto.request_id)
  }

  @Post('runs/:id/retry-delivery')
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  retryDelivery(@Param('id') id: string, @Body() dto: PiRunActionDto, @AuthUser('uid') userId: number) {
    return this.service.retryDelivery(id, userId, dto.request_id)
  }

  @Post('runs/:id/recovery-data/:action')
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  recoveryData(@Param('id') id: string, @Param('action') action: string, @Body() dto: PiRecoveryDataActionDto, @AuthUser('uid') userId: number) {
    if (action !== 'inspect' && action !== 'purge')
      throw new BadRequestException('不支持的数据管理操作')
    return this.service.requestRecoveryData(id, action, userId, dto.request_id, dto.confirm)
  }

  @Post('internal/runs/:id/maintenance-claim')
  @Public()
  @UseGuards(PiRuntimeGuard)
  claimMaintenance(@Param('id') id: string, @Body() dto: ClaimPiRunDto) {
    return this.service.claimMaintenance(id, dto.execution_id, dto.job as unknown as PiRunJob)
  }

  @Post('internal/runs/:id/maintenance-result')
  @Public()
  @UseGuards(PiRuntimeGuard)
  finishMaintenance(@Param('id') id: string, @Body() dto: PiMaintenanceResultDto) {
    return this.service.finishMaintenance(id, dto.execution_id, dto.request_id, dto.result)
  }

  @Get('runs/:id/artifacts/:artifactId')
  @Header('Cache-Control', 'private, no-store')
  // 产物单文件上限 64MiB（base64 后 ~90MiB 响应体），大包下载需要更长传输窗口（前端 timeout 120s 对齐）
  @Timeout(120 * 1000)
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  downloadArtifact(@Param('id') id: string, @Param('artifactId') artifactId: string, @AuthUser('uid') userId: number) {
    return this.service.downloadArtifact(id, artifactId, userId)
  }

  @Post('runs/:id/artifacts/:artifactId/writeback')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.RUN, piWorkflowPermissions['RUN:MANAGE'])
  writeBackArtifact(@Param('id') id: string, @Param('artifactId') artifactId: string, @AuthUser('uid') userId: number) {
    return this.service.writeBackArtifact(id, artifactId, userId)
  }

  @Get('runs/:id/events')
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  events(@Param('id') id: string, @AuthUser('uid') userId: number, @Query('after') after?: string) {
    return this.service.events(id, userId, after)
  }

  @Sse('runs/:id/stream')
  @UseGuards(PiStreamGuard)
  @Bypass()
  @ApiSecurityAuth()
  @PermAny(piWorkflowPermissions.VIEW, piWorkflowPermissions['RUN:MANAGE'])
  @SkipThrottle()
  async stream(
    @Param('id') id: string,
    @AuthUser('uid') userId: number,
    @Headers('last-event-id') lastEventId?: string,
  ) {
    if (lastEventId !== undefined && (!/^\d+$/.test(lastEventId) || !Number.isSafeInteger(Number(lastEventId))))
      throw new BadRequestException('事件游标不合法')
    await this.service.getRun(id, userId)
    return piEventStream(
      cursor => this.service.events(id, userId, cursor),
      async () => ![PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING].includes((await this.service.getRun(id, userId)).status),
      Number(lastEventId ?? 0),
    )
  }

  @Post('internal/runs/:id/events')
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  runtimeEvent(
    @Param('id') id: string,
    @Body() dto: RuntimeEventDto,
    @Headers('x-runtime-user-id') userIdHeader: string,
    @Headers('x-runtime-tenant-id') tenantId: string | undefined,
  ) {
    const userId = Number(userIdHeader)
    if (!Number.isSafeInteger(userId) || userId <= 0)
      throw new BadRequestException('运行时用户身份不合法')
    return this.service.recordRuntimeEvent(id, dto, { userId, tenantId: tenantId || null })
  }

  @Post('internal/runs/:id/claim')
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  claim(@Param('id') id: string, @Body() dto: ClaimPiRunDto) {
    return this.service.claimRun(id, dto.execution_id, dto.job as unknown as PiRunJob, dto.recovery_protocol)
  }

  @Post('internal/runs/:id/heartbeat')
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  heartbeat(@Param('id') id: string, @Body() dto: HeartbeatPiRunDto) {
    return this.service.heartbeat(id, dto.execution_id)
  }

  @Post('internal/runs/:id/resources/:resourceId')
  @Timeout(60 * 1000)
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  resource(@Param('id') id: string, @Param('resourceId') resourceId: string, @Body() dto: HeartbeatPiRunDto) {
    return this.service.readResource(id, dto.execution_id, resourceId)
  }

  /**
   * 运行时启动时拉取：本次运行可用的动态工具清单与技能内容。
   * 只下发名字、schema 与技能正文，不含任何服务地址或凭据。
   *
   * 内部要实时连各远端 MCP 做 tools/list，耗时远高于普通接口，
   * 因此覆盖全局 15s 上限（运行时那边给的是 20s）。
   */
  @Post('internal/runs/:id/tool-manifest')
  @Header('Cache-Control', 'no-store')
  @Timeout(30 * 1000)
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  toolManifest(@Param('id') id: string, @Body() dto: HeartbeatPiRunDto) {
    return this.toolProxy.manifest(id, dto.execution_id)
  }

  /**
   * 模型调用外部能力的唯一出口：由控制面代理执行，凭据不出控制面。
   * 运行时按 660s 等待（worker.ts callTool timeoutMs=660000），这里必须对齐，
   * 否则慢工具（长视频转录/抽帧）会被控制在 60s 内掐成 408 并触发重试风暴。
   */
  @Post('internal/runs/:id/tool-call')
  @Header('Cache-Control', 'no-store')
  @Timeout(660 * 1000)
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  toolCall(@Param('id') id: string, @Body() dto: PiToolCallDto) {
    return this.toolProxy.call(id, dto.execution_id, dto.tool, dto.arguments, dto.logical_call_id)
  }

  @Post('internal/runs/:id/model-policy')
  @Header('Cache-Control', 'no-store')
  @Timeout(30 * 1000)
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  modelPolicy(@Param('id') id: string, @Body() dto: HeartbeatPiRunDto) {
    return this.service.authorizeModel(id, dto.execution_id)
  }

  @Post('internal/runs/:id/cleanup-policy')
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  cleanupPolicy(@Param('id') id: string, @Body() dto: HeartbeatPiRunDto) {
    return this.service.sandboxCleanupPolicy(id, dto.execution_id)
  }

  @Post('internal/runs/:id/artifacts')
  @RouteConfig({ piRuntimeArtifact: true })
  // 产物单文件上限已放宽到 64MiB（base64 后 ~90MiB 请求体），大包上传需要更长的传输窗口
  @Timeout(300 * 1000)
  @SkipThrottle()
  @Public()
  @UseGuards(PiRuntimeGuard)
  artifact(@Param('id') id: string, @Body() dto: RuntimeArtifactDto) {
    return this.service.saveArtifact(id, dto.execution_id, dto.path, dto.content)
  }
}
