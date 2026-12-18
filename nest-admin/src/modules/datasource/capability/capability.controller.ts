import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { IdParam } from '~/common/decorators/id-param.decorator'
import { CreatorPipe } from '~/common/pipes/creator.pipe'
import { UpdaterPipe } from '~/common/pipes/updater.pipe'

import { Pagination } from '~/helper/paginate/pagination'

import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'
import { CapabilityDto, CapabilityQueryDto, CapabilityUpdateDto, SetCapabilityRolesDto } from './capability.dto'
import { CapabilityService } from './capability.service'
import { DsCapabilityConfigEntity } from './ds-capability-config.entity'

/**
 * 能力权限与数据源权限分离：能力列表/增删改查用 system:capability:*，
 * 授权（查已授权角色、拉角色列表、保存授权）统一用 system:capability:grant。
 * 权限码与 sys_menu 中的按钮项一致（见 deploy/sql/rebuild-datasource-menu.sql）。
 */
export const permissions = definePermission('system:capability', {
  LIST: 'list',
  READ: 'read',
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  GRANT: 'grant',
} as const)

/**
 * 能力管理：从数据源列表进入某数据源后维护其能力（不再独立选择数据源/数据表）。
 */
@ApiTags('Business - 数据源能力管理')
@Controller('system/data-source')
export class CapabilityController {
  constructor(private readonly capabilityService: CapabilityService) {}

  @Get(':datasourceId/capabilities')
  @ApiOperation({ summary: '获取能力列表（分页，按数据源过滤）' })
  @ApiResult({ type: [DsCapabilityConfigEntity], isPage: true })
  @Perm(permissions.LIST)
  async list(
    @Param('datasourceId', ParseIntPipe) datasourceId: number,
    @Query() dto: CapabilityQueryDto,
  ): Promise<Pagination<DsCapabilityConfigEntity>> {
    return this.capabilityService.list(datasourceId, dto)
  }

  /**
   * 授权弹窗的角色候选列表：轻量接口，仅需 grant 权限，不依赖 system:role:list。
   * 注意：本路由须声明在 capabilities/:id 之前，否则 'roles' 会被当作 :id 匹配。
   */
  @Get('capabilities/roles')
  @ApiOperation({ summary: '能力授权用：可勾选的角色列表（仅 id/name/value/status）' })
  @Perm(permissions.GRANT)
  async grantableRoles() {
    return this.capabilityService.listGrantableRoles()
  }

  @Get('capabilities/:id')
  @ApiOperation({ summary: '获取能力详情' })
  @ApiResult({ type: DsCapabilityConfigEntity })
  // 详情供编辑回显使用，有 READ 或 UPDATE 任一即可，避免只勾了编辑权限却打不开弹窗
  @PermAny(permissions.READ, permissions.UPDATE)
  async detail(@IdParam() id: number): Promise<DsCapabilityConfigEntity> {
    return this.capabilityService.detail(id)
  }

  @Post(':datasourceId/capabilities')
  @ApiOperation({ summary: '新增能力（编码、名称必填）' })
  @Perm(permissions.CREATE)
  async create(
    @Param('datasourceId', ParseIntPipe) datasourceId: number,
    @Body(CreatorPipe) dto: CapabilityDto,
  ): Promise<void> {
    await this.capabilityService.create(datasourceId, dto)
  }

  @Put('capabilities/:id')
  @ApiOperation({ summary: '更新能力（敏感列打码、输出列、SQL 等均可改）' })
  @Perm(permissions.UPDATE)
  async update(@IdParam() id: number, @Body(UpdaterPipe) dto: CapabilityUpdateDto): Promise<void> {
    await this.capabilityService.update(id, dto)
  }

  @Get('capabilities/:id/roles')
  @ApiOperation({ summary: '查询能力已授权的角色 ID 列表（回填勾选状态）' })
  @ApiResult({ type: [Number] })
  @Perm(permissions.GRANT)
  async listGrantedRoles(@IdParam() id: number): Promise<number[]> {
    return this.capabilityService.listGrantedRoleIds(id)
  }

  @Put('capabilities/:id/roles')
  @ApiOperation({ summary: '全量设置能力授权角色（roleIds 即最终集合，差量增删）' })
  @Perm(permissions.GRANT)
  async setGrantedRoles(@IdParam() id: number, @Body() dto: SetCapabilityRolesDto): Promise<void> {
    await this.capabilityService.setGrantedRoles(id, dto)
  }

  @Delete('capabilities/:id')
  @ApiOperation({ summary: '删除能力' })
  @Perm(permissions.DELETE)
  async delete(@IdParam() id: number): Promise<void> {
    await this.capabilityService.delete(id)
  }
}
