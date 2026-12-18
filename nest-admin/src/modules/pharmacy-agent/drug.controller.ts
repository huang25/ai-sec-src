import type { FastifyReply, FastifyRequest } from 'fastify'

import { BadRequestException, Body, Controller, Delete, Get, Param, PayloadTooLargeException, Post, Query, Req, Res } from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import { MinioService } from '~/modules/netdisk/storage/minio.service'

import { CheckImportDuplicateDto, ImportModeQueryDto, ListDrugsDto, ListReviewLogsDto, RecognizeDrugDto, ReviewActionDto, SaveDraftDto } from './drug.dto'
import { DrugService } from './drug.service'

/** 首营审核归属「药房药品管理」菜单，沿用页面菜单权限（与资料管理一致） */
export const drugPermissions = definePermission('agent-app:pharmacy-drug-manager', ['view'] as const)

const MAX_PDF_BYTES = 100 * 1024 * 1024
/** 单次请求的文件数上限：与前端 pharmacy-state.mjs 的 IMPORT_FILE_LIMIT 一致 */
export const MAX_IMPORT_FILES = 50
/** 单次请求总量上限：前端单文件限 20 MB，约合 25 份；超出请分批导入 */
export const MAX_IMPORT_TOTAL_BYTES = 500 * 1024 * 1024

/** 导入时每读一块就校验累计总量，超限立即中断，避免把整包读进内存 */
export function assertImportTotal(totalBytes: number, limit = MAX_IMPORT_TOTAL_BYTES) {
  if (totalBytes > limit)
    throw new PayloadTooLargeException(`单次导入总量上限 ${limit / 1024 / 1024} MB，请分批导入`)
}

/**
 * 文件数超限由 @fastify/multipart 抛 413（message 是英文的 `reach files limit`）。
 * 这里换成与总量上限同风格的中文提示；其它错误原样返回 undefined，由调用方抛原错。
 */
export function importFilesLimitMessage(error: unknown, limit = MAX_IMPORT_FILES): string | undefined {
  const code = (error as { code?: string } | null | undefined)?.code
  return code === 'FST_FILES_LIMIT' ? `单次最多导入 ${limit} 个 PDF 文件，请分批导入` : undefined
}

@ApiTags('Pharmacy Drug')
@ApiSecurityAuth()
@Controller('pharmacy-drug')
export class DrugController {
  constructor(
    private readonly service: DrugService,
    private readonly minio: MinioService,
  ) {}

  @Get()
  @ApiOperation({ summary: '药品列表（分页；admin 看全部，部门角色只看对应审批节点）' })
  @Perm(drugPermissions.VIEW)
  async list(@Query() dto: ListDrugsDto, @AuthUser('uid') userId: number, @AuthUser('roles') roles: string[] | undefined) {
    return this.service.paginate(userId, roles, dto)
  }

  /** 注意：必须声明在 @Get(':id') 之前，否则 'export' 会被当成 :id 命中详情路由 */
  @Get('export')
  @ApiOperation({ summary: '导出药品列表 xlsx（已识别 + 审核节点=it；仅 admin / it 角色）' })
  @Perm(drugPermissions.VIEW)
  async export(@AuthUser('roles') roles: string[] | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    const { fileName, content } = await this.service.exportDrugs(roles)
    reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
    return reply.send(content)
  }

  @Get(':id')
  @ApiOperation({ summary: '药品详情（含字段列表与页面图片地址）' })
  @Perm(drugPermissions.VIEW)
  async detail(@Param('id') id: string, @AuthUser('uid') userId: number) {
    return this.service.detail(userId, id)
  }

  @Post('import')
  @ApiConsumes('multipart/form-data')
  @Timeout(600000)
  @ApiOperation({ summary: '批量导入 PDF（仅 admin / goods 角色；单次最多 50 个；按文件名去重，同名跳过并在 skipped 返回；每 5 份提交一个识别工作流；页面图片首次预览时按需渲染）' })
  @Perm(drugPermissions.VIEW)
  async importPdf(@Req() req: FastifyRequest, @Query() dto: ImportModeQueryDto, @AuthUser('uid') userId: number, @AuthUser('roles') roles: string[] | undefined) {
    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    // 文件数必须显式传：@fastify/multipart 按字段合并 limits，不传会沿用全局的 files: 5
    const files = await req.files({ limits: { fileSize: MAX_PDF_BYTES, files: MAX_IMPORT_FILES } })
    const uploaded: { buffer: Buffer, fileName: string, mimetype: string, size: number }[] = []
    let totalSize = 0
    try {
      for await (const file of files) {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of file.file) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer)
          size += bytes.length
          totalSize += bytes.length
          if (size > MAX_PDF_BYTES)
            throw new BadRequestException('PDF 超过 100MB 上限')
          assertImportTotal(totalSize)
          chunks.push(bytes)
        }
        uploaded.push({ buffer: Buffer.concat(chunks), fileName: file.filename || '', mimetype: file.mimetype || '', size })
      }
    }
    catch (error) {
      const message = importFilesLimitMessage(error)
      if (message)
        throw new PayloadTooLargeException(message)
      throw error
    }
    if (uploaded.length === 0)
      throw new BadRequestException('缺少 PDF 文件')

    return this.service.importPdf(uploaded, userId, roles, dto.mode)
  }

  @Post('import/check')
  @ApiOperation({ summary: '导入前查重（只传文件名，只读）：返回库中已存在同名药品的文件，用于上传前提示将跳过' })
  @Perm(drugPermissions.VIEW)
  checkImportDuplicates(@Body() dto: CheckImportDuplicateDto, @AuthUser('roles') roles: string[] | undefined) {
    return this.service.checkImportDuplicates(dto.fileNames, roles)
  }

  @Post(':id/recognize')
  @ApiOperation({ summary: '重新识别（异步提交 First-Time 药品信息提取工作流；仅待识别/识别失败可触发；mode=fast 自适应 / precise 精准）' })
  @Perm(drugPermissions.VIEW)
  async recognize(@Param('id') id: string, @Body() dto: RecognizeDrugDto, @AuthUser('uid') userId: number) {
    return this.service.recognize(userId, id, dto.mode)
  }

  @Post(':id/ocr')
  @ApiOperation({ summary: '写入 AI 识别结果（form-data.v1 / draft.flat.json）' })
  @Perm(drugPermissions.VIEW)
  async applyOcr(@Param('id') id: string, @Body() body: any, @AuthUser('uid') userId: number) {
    return this.service.applyOcrResult(userId, id, body)
  }

  @Post(':id/draft')
  @ApiOperation({ summary: '暂存字段核对（批量保存字段值 + 审核日志，按节点角色校验）' })
  @Perm(drugPermissions.VIEW)
  async saveDraft(
    @Param('id') id: string,
    @Body() dto: SaveDraftDto,
    @AuthUser('uid') userId: number,
    @AuthUser('roles') roles: string[] | undefined,
  ) {
    return this.service.saveDraft(userId, roles, id, dto.values)
  }

  @Post(':id/review')
  @ApiOperation({ summary: '审核操作（通过/驳回/暂存，按节点角色校验）' })
  @Perm(drugPermissions.VIEW)
  async review(
    @Param('id') id: string,
    @Body() dto: ReviewActionDto,
    @AuthUser('uid') userId: number,
    @AuthUser('roles') roles: string[] | undefined,
  ) {
    return this.service.review(userId, roles, id, dto.action, dto.comment ?? null)
  }

  @Get(':id/review-logs')
  @ApiOperation({ summary: '操作记录（分页，按操作时间倒序）' })
  @Perm(drugPermissions.VIEW)
  async reviewLogs(@Param('id') id: string, @Query() dto: ListReviewLogsDto, @AuthUser('uid') userId: number) {
    return this.service.listReviewLogs(userId, id, dto.page, dto.pageSize)
  }

  @Delete(':id')
  @ApiOperation({ summary: '软删除药品（当前节点角色/admin 可删，stored 不可删；名下资料一并软删）' })
  @Perm(drugPermissions.VIEW)
  async remove(
    @Param('id') id: string,
    @AuthUser('uid') userId: number,
    @AuthUser('roles') roles: string[] | undefined,
  ) {
    return this.service.remove(userId, roles, id)
  }

  /**
   * PDF 指定页图片（后端代理返回 PNG 流）。
   * Public：img 标签直接引用无法携带 token；drug id 为随机 UUID 不可枚举。
   */
  @Get(':id/page/:page')
  @Public()
  @Timeout(60000)
  @ApiOperation({ summary: '获取 PDF 指定页图片（首次访问时按需渲染并缓存）' })
  async getPageImage(
    @Param('id') id: string,
    @Param('page') page: number,
    @Res() res: FastifyReply,
  ) {
    const key = await this.service.getPageImageKey(id, Number(page))
    res.header('Content-Type', 'image/png')
    res.header('Cache-Control', 'public, max-age=86400')
    return res.send(await this.minio.getObject(key))
  }

  /** PDF 原文件下载（后端代理流；id 为随机 UUID 不可枚举） */
  @Get(':id/pdf')
  @Public()
  @ApiOperation({ summary: '下载原图 PDF（后端代理流）' })
  async getPdf(
    @Param('id') id: string,
    @Res() res: FastifyReply,
  ) {
    const key = await this.service.getPdfKey(id)
    res.header('Content-Type', 'application/pdf')
    res.header('X-Content-Type-Options', 'nosniff')
    res.header('Cache-Control', 'no-store')
    return res.send(await this.minio.getObject(key))
  }
}
