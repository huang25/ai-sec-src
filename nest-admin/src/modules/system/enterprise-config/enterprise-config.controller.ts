import type { FastifyRequest } from 'fastify'

import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Req } from '@nestjs/common'
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import dayjs from 'dayjs'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { FileUploadDto } from '~/modules/tools/upload/upload.dto'
import { getExtname } from '~/utils/file.util'

import {
  CreateEnterpriseConfigSchemeDto,
  EnterpriseConfigSchemeVo,
  UpdateEnterpriseConfigSchemeDto,
} from './enterprise-config-scheme.dto'
import { EnterpriseConfigDto } from './enterprise-config.dto'
import { EnterpriseConfigService } from './enterprise-config.service'

export const permissions = definePermission('system:enterprise-config', {
  READ: 'read',
  UPDATE: 'update',
} as const)

@ApiTags('System - 企业配置模块')
@ApiSecurityAuth()
@Controller('enterprise-config')
export class EnterpriseConfigController {
  constructor(
    private enterpriseConfigService: EnterpriseConfigService,
    private minio: MinioService,
  ) {}

  /** 上传品牌图到共享对象存储，返回可直接预览的签名 URL（保存时后端归一化回 objectKey） */
  @Post('upload')
  @ApiOperation({ summary: '上传品牌图片到共享对象存储' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: FileUploadDto })
  @Perm(permissions.UPDATE)
  async uploadBrandAsset(@Req() req: FastifyRequest) {
    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    const file = await req.file()
    if (!file)
      throw new BadRequestException('未找到上传文件')

    const ext = getExtname(file.filename)
    const name = `${dayjs().format('YYYYMMDDHHmmSSS')}-${Math.random().toString(36).slice(2, 8)}${ext}`
    const key = `brand/${dayjs().format('YYYY-MM-DD')}/${name}`

    try {
      await this.minio.put(key, await file.toBuffer(), undefined, { contentType: file.mimetype })
      // 返回签名 URL 供管理页直接预览；保存时由 service 归一化回 objectKey
      const url = await this.minio.getDownloadUrl(key)
      return { filename: url }
    }
    catch {
      throw new BadRequestException('品牌图片上传失败，请稍后重试')
    }
  }

  /** 当前生效配置（管理端） */
  @Get()
  @ApiOperation({ summary: '获取当前生效的企业配置' })
  @ApiResult({ type: EnterpriseConfigDto })
  @Perm(permissions.READ)
  async getConfig() {
    return this.enterpriseConfigService.getConfig()
  }

  /**
   * 登录页、浏览器标题在登录前就要拿到品牌配置，因此这里必须免登录。
   * 返回的都是公开的品牌展示信息，不含敏感数据。
   */
  @Get('public')
  @Public()
  @ApiOperation({ summary: '获取当前生效的企业配置（公开，免登录）' })
  @ApiResult({ type: EnterpriseConfigDto })
  async getPublicConfig() {
    return this.enterpriseConfigService.getConfig()
  }

  /** 方案列表 */
  @Get('scheme')
  @ApiOperation({ summary: '获取企业配置方案列表' })
  @ApiResult({ type: [EnterpriseConfigSchemeVo] })
  @Perm(permissions.READ)
  async listSchemes() {
    return this.enterpriseConfigService.listSchemes()
  }

  @Post('scheme')
  @ApiOperation({ summary: '新建企业配置方案' })
  @Perm(permissions.UPDATE)
  async createScheme(@Body() dto: CreateEnterpriseConfigSchemeDto) {
    return this.enterpriseConfigService.createScheme(dto)
  }

  @Put('scheme/:id')
  @ApiOperation({ summary: '更新企业配置方案' })
  @Perm(permissions.UPDATE)
  async updateScheme(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateEnterpriseConfigSchemeDto) {
    return this.enterpriseConfigService.updateScheme(id, dto)
  }

  @Delete('scheme/:id')
  @ApiOperation({ summary: '删除企业配置方案' })
  @Perm(permissions.UPDATE)
  async deleteScheme(@Param('id', ParseIntPipe) id: number) {
    await this.enterpriseConfigService.deleteScheme(id)
  }

  /** 应用方案：切换当前生效的品牌配置 */
  @Post('scheme/:id/apply')
  @ApiOperation({ summary: '应用企业配置方案' })
  @Perm(permissions.UPDATE)
  async applyScheme(@Param('id', ParseIntPipe) id: number) {
    await this.enterpriseConfigService.applyScheme(id)
  }
}
