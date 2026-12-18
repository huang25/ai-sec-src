import { Body, Controller, Get, Post, Query } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'

import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import {
  BatchQueryFilePermissionDto,
  BatchSaveFilePermissionDto,
  EffectivePermissionItemDto,
  EffectivePermissionQueryDto,
  FilePermissionGroupDto,
  FilePermissionItemDto,
  QueryFilePermissionDto,
  SaveFilePermissionDto,
} from './file-permission.dto'
import { FilePermissionService } from './file-permission.service'

export const permissions = definePermission('netdisk:permission', {
  LIST: 'list',
  UPDATE: 'update',
} as const)

@ApiTags('NetDiskPermission - 文件权限配置')
@Controller('permission')
export class FilePermissionController {
  constructor(private readonly permissionService: FilePermissionService) {}

  @Get()
  @ApiOperation({ summary: '获取文件或文件夹已配置的角色权限' })
  @ApiOkResponse({ type: [FilePermissionItemDto] })
  @Perm(permissions.LIST)
  async get(@Query() dto: QueryFilePermissionDto): Promise<FilePermissionItemDto[]> {
    return this.permissionService.getByPath(dto.path, dto.type)
  }

  @Post()
  @ApiOperation({ summary: '保存文件或文件夹的角色权限' })
  @Perm(permissions.UPDATE)
  async save(@Body() dto: SaveFilePermissionDto): Promise<void> {
    await this.permissionService.save(dto)
  }

  @Post('batch')
  @ApiOperation({ summary: '批量保存文件或文件夹的角色权限' })
  @Perm(permissions.UPDATE)
  async saveBatch(@Body() dto: BatchSaveFilePermissionDto): Promise<void> {
    await this.permissionService.saveBatch(dto)
  }

  @Post('batch/query')
  @ApiOperation({ summary: '批量获取文件或文件夹的角色权限' })
  @ApiOkResponse({ type: [FilePermissionGroupDto] })
  @Perm(permissions.LIST)
  async batchQuery(@Body() dto: BatchQueryFilePermissionDto): Promise<FilePermissionGroupDto[]> {
    return this.permissionService.getByTargets(dto.targets)
  }

  // 只返回"当前登录用户自己"的有效权限，不涉及他人配置，
  // 因此不要求权限配置权限点：否则没有 permission:list 的普通用户取不到 ACL，
  // 编辑/删除等按钮会被误判为无权限
  @Post('effective')
  @ApiOperation({ summary: '批量获取当前用户对路径的有效权限（按钮显隐）' })
  @ApiOkResponse({ type: [EffectivePermissionItemDto] })
  async effective(
    @Body() dto: EffectivePermissionQueryDto,
    @AuthUser('uid') uid: number,
  ): Promise<EffectivePermissionItemDto[]> {
    return this.permissionService.getEffectiveForPaths(dto.paths, uid)
  }
}
