import { Body, Controller, Get, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { buildFileBaseUrl, buildFileUrl } from '~/modules/netdisk/storage/file-url.builder'

import { PreviewFileUrlDto, UpdateFileConfigDto } from './file-config.dto'
import { FileConfigService, FileConfigView } from './file-config.service'

export const permissions = definePermission('system:file-config', {
  LIST: 'list',
  READ: 'read',
  UPDATE: 'update',
} as const)

@ApiTags('System - 文件配置模块')
@ApiSecurityAuth()
@Controller('file-config')
export class FileConfigController {
  constructor(private readonly fileConfigService: FileConfigService) {}

  @Get()
  @ApiOperation({ summary: '获取文件配置' })
  @Perm(permissions.READ)
  async get(): Promise<FileConfigView> {
    return this.fileConfigService.get()
  }

  @Post()
  @ApiOperation({ summary: '更新文件配置（保存后即时生效）' })
  @Perm(permissions.UPDATE)
  async update(@Body() dto: UpdateFileConfigDto): Promise<FileConfigView> {
    return this.fileConfigService.update(dto)
  }

  @Get('preview-url')
  @ApiOperation({ summary: '按当前配置预览文件对外地址' })
  @Perm(permissions.READ)
  async previewUrl(@Query() dto: PreviewFileUrlDto): Promise<{ baseUrl: string | null, url: string | null }> {
    const config = await this.fileConfigService.get()
    const key = dto.key?.trim() || 'netdisk/'
    const useCdn = dto.useCdn === true
    return {
      baseUrl: buildFileBaseUrl(config, { useCdn }),
      url: buildFileUrl(key, config, { useCdn }),
    }
  }
}
