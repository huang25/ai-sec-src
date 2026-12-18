import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'

import { ChannelCreateDto, ChannelDeepTestDto, ChannelListDto, ChannelStatusDto, ChannelTestListDto, ChannelUpdateDto, ProbeModelsDto, TestRemoteDto } from './channel.dto'
import { ChannelService } from './channel.service'

export const gwChannelPermissions = definePermission('gw:channel', {
  VIEW: 'view',
  CREATE: 'create',
  EDIT: 'edit',
  TOGGLE: 'toggle',
  DELETE: 'delete',
} as const)

@ApiTags('Gateway - 模型网关·渠道管理')
@Controller('channels')
export class ChannelController {
  constructor(private readonly channelService: ChannelService) {}

  @Get()
  @ApiOperation({ summary: 'C1 渠道列表（响应剔除 key）' })
  @Perm(gwChannelPermissions.VIEW)
  async list(@Query() dto: ChannelListDto) {
    return await this.channelService.list(dto)
  }

  @Get(':id')
  @ApiOperation({ summary: 'C2 渠道详情（含映射与模型数）' })
  @Perm(gwChannelPermissions.VIEW)
  async detail(@Param('id', ParseIntPipe) id: number) {
    return await this.channelService.detail(id)
  }

  @Post()
  @ApiOperation({ summary: 'C3 创建渠道' })
  @Perm(gwChannelPermissions.CREATE)
  async create(@Body() dto: ChannelCreateDto, @AuthUser('uid') uid: number) {
    return await this.channelService.create(dto, uid)
  }

  @Put(':id')
  @ApiOperation({ summary: 'C4 更新渠道（地址/认证/映射变更后返回 retest_required；自动同步模型目录）' })
  @Perm(gwChannelPermissions.EDIT)
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: ChannelUpdateDto, @AuthUser('uid') uid: number) {
    return await this.channelService.update(id, dto, uid)
  }

  @Post('probe-models')
  @ApiOperation({ summary: '直连上游探测模型清单（{base_url}/v1/models，新增/编辑渠道通用）' })
  @PermAny(gwChannelPermissions.CREATE, gwChannelPermissions.EDIT)
  @Timeout(20_000)
  async probeModels(@Body() dto: ProbeModelsDto) {
    return await this.channelService.probeModels(dto)
  }

  @Post('test-remote')
  @ApiOperation({ summary: '保存前预测试（直连上游 chat/completions，创建/编辑表单内执行）' })
  @PermAny(gwChannelPermissions.CREATE, gwChannelPermissions.EDIT)
  @Timeout(25_000)
  async testRemote(@Body() dto: TestRemoteDto) {
    return await this.channelService.testRemote(dto)
  }

  @Post(':id/status')
  @ApiOperation({ summary: 'C5 渠道启停（可附操作原因，写入审计日志）' })
  @Perm(gwChannelPermissions.TOGGLE)
  async toggle(@Param('id', ParseIntPipe) id: number, @Body() dto: ChannelStatusDto, @AuthUser('uid') uid: number) {
    await this.channelService.toggle(id, dto.enabled, uid, dto.reason)
  }

  @Delete(':id')
  @ApiOperation({ summary: 'C6 删除渠道（模型目录条目级联删除；可附操作原因）' })
  @Perm(gwChannelPermissions.DELETE)
  async remove(@Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }, @AuthUser('uid') uid: number) {
    await this.channelService.remove(id, uid, body?.reason)
  }

  // v3：原 C7 fetch-models（经 new-api）已由 POST /gw/channels/probe-models（直连上游）替代

  @Post(':id/deep-test')
  @ApiOperation({ summary: 'C8 深度测试（connectivity/chat/stream/usage/tools，异步台账）' })
  @Perm(gwChannelPermissions.EDIT)
  @Timeout(40_000)
  async deepTest(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChannelDeepTestDto,
    @AuthUser('uid') uid: number,
  ) {
    return await this.channelService.deepTest(id, uid, dto.model)
  }

  @Get(':id/tests')
  @ApiOperation({ summary: 'C9 渠道测试历史' })
  @Perm(gwChannelPermissions.VIEW)
  async testHistory(
    @Param('id', ParseIntPipe) id: number,
    @Query() dto: ChannelTestListDto,
  ) {
    return await this.channelService.testHistory(id, dto)
  }
}
