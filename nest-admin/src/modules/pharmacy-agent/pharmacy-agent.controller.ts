import type { FastifyRequest } from 'fastify'
import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { PiRunActionDto } from '~/modules/pi-workflows/pi-workflow.dto'

import { CreatePrescriptionDto, ListPrescriptionsDto } from './pharmacy-agent.dto'
import { PharmacyAgentService } from './pharmacy-agent.service'

export const pharmacyPermissions = definePermission('agent-app:pharmacy', ['list', 'submit', 'resume'] as const)

/** 单文件上限与 pi_resources 一致（2 MiB），在 multipart 层就拒绝超限上传 */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024

const ALLOWED_MIMETYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])

@ApiTags('Pharmacy Agent')
@ApiSecurityAuth()
@Controller('pharmacy-agent')
export class PharmacyAgentController {
  constructor(private readonly service: PharmacyAgentService) {}

  @Post('prescriptions')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传药单图片并提交智能体识别' })
  @Perm(pharmacyPermissions.SUBMIT)
  async create(
    @Req() req: FastifyRequest,
    @Query() dto: CreatePrescriptionDto,
    @AuthUser('uid') userId: number,
  ) {
    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } })
    if (!file)
      throw new BadRequestException('缺少待识别的图片文件')
    if (file.mimetype && !ALLOWED_MIMETYPES.has(file.mimetype))
      throw new BadRequestException(`不支持的文件类型 ${file.mimetype}，仅支持 png/jpg/jpeg/webp/pdf`)

    // 2 MiB 内小图，直接内存聚合（超限由 limits.fileSize 拦截）
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of file.file) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer)
      size += bytes.length
      if (size > MAX_IMAGE_BYTES)
        throw new BadRequestException('图片超过 2 MiB 上限，请压缩后重新上传')
      chunks.push(bytes)
    }

    return this.service.create(
      { buffer: Buffer.concat(chunks), fileName: file.filename || '', mimetype: file.mimetype || '' },
      dto.idempotency_key,
      userId,
    )
  }

  @Get('prescriptions')
  @ApiOperation({ summary: '识别历史列表（分页）' })
  @Perm(pharmacyPermissions.LIST)
  async list(@Query() dto: ListPrescriptionsDto, @AuthUser('uid') userId: number) {
    return this.service.paginate(userId, dto.page, dto.pageSize)
  }

  @Get('prescriptions/:id')
  @ApiOperation({ summary: '识别详情（含结果与原图地址）' })
  @Perm(pharmacyPermissions.LIST)
  async detail(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.detail(id, userId)
  }

  @Post('prescriptions/:id/resume')
  @Perm(pharmacyPermissions.RESUME)
  resume(@Param('id', ParseIntPipe) id: number, @Body() dto: PiRunActionDto, @AuthUser('uid') userId: number) {
    return this.service.resume(id, userId, dto.request_id)
  }

  @Post('prescriptions/:id/retry-delivery')
  @Perm(pharmacyPermissions.RESUME)
  retryDelivery(@Param('id', ParseIntPipe) id: number, @Body() dto: PiRunActionDto, @AuthUser('uid') userId: number) {
    return this.service.retryDelivery(id, userId, dto.request_id)
  }
}
