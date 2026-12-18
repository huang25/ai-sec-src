import type { FastifyRequest } from 'fastify'
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'
import { PiRunActionDto } from '~/modules/pi-workflows/pi-workflow.dto'
import { MenuService } from '~/modules/system/menu/menu.service'

import {
  BatchStartTasksDto,
  CreateRuleDto,
  CreateTeachingTaskDto,
  ExportTaskDto,
  ListOperationLogsDto,
  ListTeachingTasksDto,
  ProbeDurationDto,
  StartTaskDto,
  UpdateTeachingTaskDto,
} from './teaching-agent.dto'
import { TeachingAgentService } from './teaching-agent.service'

export const teachingPermissions = definePermission('agent-app:teaching', ['list', 'submit', 'evaluate', 'edit', 'delete', 'manage', 'rule', 'log', 'export'] as const)

/** 音视频单文件上限 500 MiB */
const MAX_MEDIA_BYTES = 500 * 1024 * 1024

@ApiTags('Teaching Agent')
@ApiSecurityAuth()
@Controller('teaching-agent')
export class TeachingAgentController {
  constructor(private readonly service: TeachingAgentService, private readonly menus: MenuService) {}

  private async hasPermission(user: IAuthUser, permission: string): Promise<boolean> {
    return !!user.roles?.includes('admin') || (await this.menus.getPermissions(user.uid)).includes(permission)
  }

  private async canEvaluate(user: IAuthUser): Promise<boolean> {
    if (user.roles?.includes('admin'))
      return true
    const permissions = await this.menus.getPermissions(user.uid)
    return permissions.includes(teachingPermissions.EVALUATE) || permissions.includes(teachingPermissions.MANAGE)
  }

  /** 查看由 RBAC guard 校验；执行可以由独立按钮或管理所有课程授权。 */
  private async assertCanEvaluate(user: IAuthUser) {
    if (!await this.canEvaluate(user))
      throw new ForbiddenException('无权执行测评，请联系管理员配置“执行测评”权限')
  }

  // -------------------------------------------------------------------------
  // 任务 CRUD
  // -------------------------------------------------------------------------

  /**
   * 第一步：单独上传课堂音视频（multipart）。
   *
   * 只做校验 + MinIO 落盘，返回 objectKey；不触碰 PI 提交链路，
   * 耗时主要由网络传输决定。拆开的目的：上传与任务提交解耦，
   * 避免整个链路串行叠加把接口拖过全局 15s 超时。
   */
  @Post('media')
  @Timeout(120 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传课堂视频文件（第一步，返回 objectKey）' })
  @PermAny(teachingPermissions.SUBMIT, teachingPermissions.MANAGE)
  async uploadMedia(
    @Req() req: FastifyRequest,
    @AuthUser('uid') userId: number,
  ) {
    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    const file = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } })
    if (!file)
      throw new BadRequestException('缺少待上传的视频文件')

    // 内存聚合（500 MiB 内，超限由 limits.fileSize 拦截）
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of file.file) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer)
      size += bytes.length
      if (size > MAX_MEDIA_BYTES)
        throw new BadRequestException('文件超过 500 MiB 上限')
      chunks.push(bytes)
    }

    return this.service.uploadMedia(
      { buffer: Buffer.concat(chunks), fileName: file.filename || '', mimetype: file.mimetype || '' },
      userId,
    )
  }

  /**
   * 视频时长探测：前端浏览器读不到时长（codec 不支持等）时的兜底。
   *
   * 独立于 PI 产物体系，直接从 MinIO 流式拉视频容器头部元数据解析，
   * 只读几十 KB～几 MB，不下载整个文件。权限同上传（SUBMIT）。
   */
  @Post('media/probe-duration')
  @Timeout(30 * 1000)
  @ApiOperation({ summary: '探测视频时长（MinIO 流式读容器元数据，不依赖 PI）' })
  @PermAny(teachingPermissions.SUBMIT, teachingPermissions.MANAGE)
  async probeDuration(@Body() dto: ProbeDurationDto, @AuthUser('uid') userId: number) {
    // 归属校验：objectKey 第三段是上传者 ID，只允许探测本人上传的视频
    const owner = Number(dto.object_key.split('/')[2])
    if (owner !== userId)
      throw new BadRequestException('只能探测本人上传的视频')

    const duration = await this.service.probeDuration(dto.object_key)
    return duration ?? { duration: null, seconds: null }
  }

  /**
   * 第二步：创建测评任务（JSON body + objectKey）。
   *
   * 文件已由第一步落盘，这里只做资源登记 + PI 工作流提交 + 台账写入，
   * 本身很快；仍加 @Timeout 覆盖，避免 PI 提交抖动时被全局 15s 授断。
   */
  @Post('tasks')
  @Timeout(60 * 1000)
  @ApiOperation({ summary: '创建测评任务（第二步，JSON + objectKey）' })
  @PermAny(teachingPermissions.SUBMIT, teachingPermissions.MANAGE)
  async createTask(
    @Body() dto: CreateTeachingTaskDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.createTask(dto, user.uid, await this.canEvaluate(user))
  }

  @Get('tasks')
  @ApiOperation({ summary: '任务列表（分页+筛选）' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async listTasks(
    @Query() dto: ListTeachingTasksDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.listTasks(user.uid, dto, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Get('tasks/:id')
  @ApiOperation({ summary: '任务详情（含 report + 媒体 URL）' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async getTaskDetail(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.getTaskDetail(id, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Patch('tasks/:id')
  @ApiOperation({ summary: '编辑任务信息' })
  @PermAny(teachingPermissions.EDIT, teachingPermissions.MANAGE)
  async updateTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTeachingTaskDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.updateTask(id, dto, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Delete('tasks/:id')
  @ApiOperation({ summary: '删除任务' })
  @PermAny(teachingPermissions.DELETE, teachingPermissions.MANAGE)
  async deleteTask(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.deleteTask(id, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  // -------------------------------------------------------------------------
  // 任务操作
  // -------------------------------------------------------------------------

  @Post('tasks/:id/start')
  @ApiOperation({ summary: '启动测评（需执行测评或管理所有课程权限）' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async startTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StartTaskDto,
    @AuthUser() user: IAuthUser,
  ) {
    await this.assertCanEvaluate(user)
    return this.service.startTask(id, dto, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Post('tasks/batch-start')
  @ApiOperation({ summary: '批量启动测评（管理员勾选多门待测评课程后一次启动，仅写一条批量测评日志）' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async batchStartTasks(
    @Body() dto: BatchStartTasksDto,
    @AuthUser() user: IAuthUser,
  ) {
    await this.assertCanEvaluate(user)
    return this.service.batchStartTasks(dto.ids, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Post('tasks/:id/resume')
  @PermAny(teachingPermissions.EVALUATE, teachingPermissions.MANAGE)
  async resumeTask(@Param('id', ParseIntPipe) id: number, @Body() dto: PiRunActionDto, @AuthUser() user: IAuthUser) {
    return this.service.resumeTask(id, dto.request_id, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Post('tasks/:id/retry-delivery')
  @PermAny(teachingPermissions.EVALUATE, teachingPermissions.MANAGE)
  async retryDelivery(@Param('id', ParseIntPipe) id: number, @Body() dto: PiRunActionDto, @AuthUser() user: IAuthUser) {
    return this.service.retryDelivery(id, dto.request_id, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  @Post('tasks/:id/retry')
  @ApiOperation({ summary: '重试失败任务' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async retryTask(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser() user: IAuthUser,
  ) {
    await this.assertCanEvaluate(user)
    return this.service.retryTask(id, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  // -------------------------------------------------------------------------
  // 评测规则管理
  // -------------------------------------------------------------------------

  @Get('rules')
  @ApiOperation({ summary: '评测规则列表（内置 + 自定义），publishedOnly=true 仅返回已发布' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async listRules(
    @Query('publishedOnly') publishedOnly?: string,
  ) {
    return this.service.listRules(publishedOnly === 'true')
  }

  @Post('rules')
  @ApiOperation({ summary: '新增自定义评测规则' })
  @Perm(teachingPermissions.RULE)
  async createRule(
    @Body() dto: CreateRuleDto,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.createRule(dto, userId)
  }

  @Patch('rules/:id')
  @ApiOperation({ summary: '更新自定义评测规则' })
  @Perm(teachingPermissions.RULE)
  async updateRule(
    @Param('id') id: string,
    @Body() dto: CreateRuleDto,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.updateRule(id, dto, userId)
  }

  @Delete('rules/:id')
  @ApiOperation({ summary: '删除自定义评测规则' })
  @Perm(teachingPermissions.RULE)
  async deleteRule(
    @Param('id') id: string,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.deleteRule(id, userId)
  }

  // -------------------------------------------------------------------------
  // 操作日志
  // -------------------------------------------------------------------------

  @Get('operation-logs')
  @ApiOperation({ summary: '操作日志列表（按权限限制数据范围）' })
  @PermAny(teachingPermissions.LOG, teachingPermissions.MANAGE)
  async listOperationLogs(
    @Query() dto: ListOperationLogsDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.listOperationLogs(user.uid, await this.hasPermission(user, teachingPermissions.MANAGE), dto)
  }

  // -------------------------------------------------------------------------
  // 导出
  // -------------------------------------------------------------------------

  @Get('tasks/:id/export')
  @ApiOperation({ summary: '导出报告（返回报告数据，前端构造文件）' })
  @PermAny(teachingPermissions.EXPORT, teachingPermissions.MANAGE)
  async exportTask(
    @Param('id', ParseIntPipe) id: number,
    @Query() dto: ExportTaskDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.exportTask(id, dto, user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }

  // -------------------------------------------------------------------------
  // 工作台摘要
  // -------------------------------------------------------------------------

  @Get('summary')
  @ApiOperation({ summary: '工作台摘要统计（管理员看全平台，普通用户看自己）' })
  @PermAny(teachingPermissions.LIST, teachingPermissions.MANAGE)
  async summary(@AuthUser() user: IAuthUser) {
    return this.service.summary(user.uid, await this.hasPermission(user, teachingPermissions.MANAGE))
  }
}
