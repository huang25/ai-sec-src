import type { MultipartFile } from '@fastify/multipart'
import type { FastifyReply, FastifyRequest } from 'fastify'

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'

import { Bypass } from '~/common/decorators/bypass.decorator'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { createStoredZipStream } from './pharmacy-material-zip'
import { MATERIAL_MAX_BYTES, MATERIAL_MAX_FILES } from './pharmacy-material.constants'
import {
  ListPharmacyMaterialsDto,
  MaterialIdsDto,
  UpdatePharmacyMaterialDto,
} from './pharmacy-material.dto'
import { PharmacyMaterialService } from './pharmacy-material.service'

/** 资料管理归属「药房药品管理」菜单，沿用页面菜单权限 */
export const pharmacyMaterialPermissions = definePermission('agent-app:pharmacy-drug-manager', ['view'] as const)

@ApiTags('Pharmacy Materials')
@ApiSecurityAuth()
@Controller('pharmacy-agent')
export class PharmacyMaterialController {
  constructor(private readonly service: PharmacyMaterialService) {}

  @Get('drugs/:drugId/materials')
  @ApiOperation({ summary: '资料列表（服务端分页，默认 10 条/页）' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  list(@Param('drugId') drugId: string, @Query() dto: ListPharmacyMaterialsDto) {
    return this.service.list(drugId, dto)
  }

  @Post('drugs/:drugId/materials')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '多文件上传资料（单文件 20 MB，最多 20 个）' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  async upload(
    @Param('drugId') drugId: string,
    @Req() req: FastifyRequest,
    @AuthUser('uid') userId: number,
  ) {
    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    const parts = req.files({
      limits: { fileSize: MATERIAL_MAX_BYTES, files: MATERIAL_MAX_FILES },
      // 超限文件截断后继续解析后续文件，由 service 按文件返回失败原因
      throwFileSizeLimit: false,
    })
    return this.service.upload(drugId, fileParts(parts), userId)
  }

  @Patch('drugs/:drugId/materials/:id')
  @ApiOperation({ summary: '修改资料分类（空字符串表示未分类）' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  updateCategory(
    @Param('drugId') drugId: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePharmacyMaterialDto,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.updateCategory(drugId, id, dto, userId)
  }

  @Delete('drugs/:drugId/materials/:id')
  @ApiOperation({ summary: '软删除单份资料' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  remove(
    @Param('drugId') drugId: string,
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.remove(drugId, id, userId)
  }

  @Post('drugs/:drugId/materials/batch-delete')
  @ApiOperation({ summary: '批量软删除资料' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  batchRemove(
    @Param('drugId') drugId: string,
    @Body() dto: MaterialIdsDto,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.batchRemove(drugId, dto, userId)
  }

  @Get('drugs/:drugId/materials/:id/download')
  @Bypass()
  @ApiOperation({ summary: '下载资料原件（后端代理流式返回）' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  async download(
    @Param('drugId') drugId: string,
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') userId: number,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.service.openDownload(drugId, id, userId)
    reply.header('Content-Type', file.mimeType)
    reply.header('Content-Length', String(file.size))
    reply.header('Content-Disposition', contentDisposition('attachment', file.name))
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'no-store')
    return reply.send(file.stream)
  }

  @Get('drugs/:drugId/materials/:id/preview')
  @ApiOperation({ summary: '获取 PDF/图片的预览元信息与同源预览地址' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  preview(
    @Param('drugId') drugId: string,
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') userId: number,
  ) {
    return this.service.preview(drugId, id)
  }

  @Get('drugs/:drugId/materials/:id/preview/file')
  @Bypass()
  @ApiOperation({ summary: '预览资料原件（后端代理流式 inline 返回）' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  async previewFile(
    @Param('drugId') drugId: string,
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') userId: number,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.service.openPreviewFile(drugId, id, userId)
    reply.header('Content-Type', file.mimeType)
    reply.header('Content-Length', String(file.size))
    reply.header('Content-Disposition', contentDisposition('inline', file.name))
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'no-store')
    return reply.send(file.stream)
  }

  @Post('drugs/:drugId/materials/batch-download')
  @Bypass()
  @ApiOperation({ summary: '批量下载：服务端流式打包 ZIP，跳过失效文件' })
  @Perm(pharmacyMaterialPermissions.VIEW)
  async batchDownload(
    @Param('drugId') drugId: string,
    @Body() dto: MaterialIdsDto,
    @AuthUser('uid') userId: number,
    @Res() reply: FastifyReply,
  ) {
    const archive = await this.service.prepareBatchDownload(drugId, dto, userId)
    reply.header('Content-Type', 'application/zip')
    reply.header('Content-Disposition', contentDisposition('attachment', archive.fileName))
    reply.header('X-Skipped-Count', String(archive.skipped))
    reply.header('Access-Control-Expose-Headers', 'X-Skipped-Count, Content-Disposition')
    reply.header('Cache-Control', 'no-store')
    return reply.send(createStoredZipStream(archive.entries))
  }
}

/** 过滤 multipart 中的非文件字段，只把文件流交给 service 顺序消费 */
async function* fileParts(parts: AsyncIterable<MultipartFile | { type: 'field' }>): AsyncGenerator<MultipartFile> {
  for await (const part of parts) {
    if (part.type === 'file')
      yield part
  }
}

/** RFC 5987：ASCII 兜底 + UTF-8 文件名，兼容中文资料名 */
function contentDisposition(type: 'inline' | 'attachment', name: string): string {
  const fallback = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'download'
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}
