import type { FastifyRequest } from 'fastify'
import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { CompileDocTemplateDto, CreateDocDocumentDto, CreateDocTemplateDto, ListDocDocumentsDto, ListDocTemplatesDto, RegenerateDocDocumentDto, ReorderDocCategoryDto, SaveDocCategoryDto, UpdateDocTemplateDto } from './doc-studio.dto'
import { DocStudioService } from './doc-studio.service'

/** 与前端 teachingAgent 保持一致的权限命名风格 */
export const docStudioPermissions = definePermission('agent-app:doc-studio', ['list', 'submit'] as const)

/** 模板单文件上限 30 MiB */
const MAX_TEMPLATE_BYTES = 30 * 1024 * 1024
/** 素材单文件上限 100 MiB */
const MAX_MATERIAL_BYTES = 100 * 1024 * 1024

/** 读取 multipart 单文件到内存（带大小上限） */
async function readMultipartFile(req: FastifyRequest, maxBytes: number) {
  if (!req.isMultipart())
    throw new BadRequestException('Request is not multipart')

  const file = await req.file({ limits: { fileSize: maxBytes, files: 1 } })
  if (!file)
    throw new BadRequestException('缺少待上传的文件')

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of file.file) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer)
    size += bytes.length
    if (size > maxBytes)
      throw new BadRequestException('文件超过大小上限')
    chunks.push(bytes)
  }
  return {
    buffer: Buffer.concat(chunks),
    fileName: file.filename || '',
    mimetype: file.mimetype || '',
  }
}

@ApiTags('Doc Studio')
@ApiSecurityAuth()
@Controller('doc-studio')
export class DocStudioController {
  constructor(private readonly service: DocStudioService) {}

  // -------------------------------------------------------------------------
  // 模板中心
  // -------------------------------------------------------------------------

  /*
   * 分类接口刻意挂在 `categories` 顶级前缀，而不是 `templates/categories`：
   * Fastify 同一路径层级下 `templates/categories`（静态段）与
   * `templates/:id`（参数段）会生成冲突的路由树，后注册的一条被静默丢弃，
   * 表现为打开模板中心时 GET /api/doc-studio/templates/categories 直接 404。
   */

  /** 模板分类列表（含各分类模板数，供「分类管理」弹框） */
  @Get('categories')
  @Perm(docStudioPermissions.LIST)
  categories() {
    return this.service.listCategories()
  }

  /** 新增 / 重命名分类 */
  @Post('categories')
  @Perm(docStudioPermissions.SUBMIT)
  saveCategory(@Body() dto: SaveDocCategoryDto) {
    return this.service.saveCategory(dto)
  }

  /** 分类排序（上移 / 下移） */
  @Post('categories/reorder')
  @Perm(docStudioPermissions.SUBMIT)
  reorderCategory(@Body() dto: ReorderDocCategoryDto) {
    return this.service.reorderCategory(dto)
  }

  /** 删除分类（仍有模板时拒绝） */
  @Delete('categories/:name')
  @Perm(docStudioPermissions.SUBMIT)
  removeCategory(@Param('name') name: string) {
    return this.service.removeCategory(decodeURIComponent(name))
  }

  /**
   * 第一步：上传 Word 模板原件并解析占位符。
   *
   * 只落盘 + 解析，不写数据库；返回解析结果供用户确认后再登记。
   */
  @Post('templates/media')
  @Timeout(120 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传 Word 模板（第一步，返回 objectKey 与占位符解析结果）' })
  @Perm(docStudioPermissions.SUBMIT)
  async uploadTemplate(@Req() req: FastifyRequest, @AuthUser('uid') userId: number) {
    const file = await readMultipartFile(req, MAX_TEMPLATE_BYTES)
    return this.service.uploadTemplate(file, userId)
  }

  /** 第二步：登记模板 */
  @Post('templates')
  @Timeout(60 * 1000)
  @ApiOperation({ summary: '登记模板（第二步，JSON + objectKey）' })
  @Perm(docStudioPermissions.SUBMIT)
  createTemplate(@Body() dto: CreateDocTemplateDto, @AuthUser('uid') userId: number) {
    return this.service.createTemplate(dto, userId)
  }

  @Get('templates')
  @ApiOperation({ summary: '模板列表（管理员看全部，普通用户看自己）' })
  @Perm(docStudioPermissions.LIST)
  listTemplates(@Query() dto: ListDocTemplatesDto, @AuthUser() user: IAuthUser) {
    return this.service.listTemplates(user.uid, !!user.roles?.includes('admin'), dto)
  }

  @Get('templates/:id')
  @ApiOperation({ summary: '模板详情（含占位符清单）' })
  @Perm(docStudioPermissions.LIST)
  getTemplate(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.getTemplate(id, user.uid, !!user.roles?.includes('admin'))
  }

  @Post('templates/:id/compile')
  @Timeout(120000)
  @ApiOperation({ summary: '自动编制模板、试渲染并校验，生成不可变版本' })
  @Perm(docStudioPermissions.SUBMIT)
  compileTemplate(@Param('id', ParseIntPipe) id: number, @Body() dto: CompileDocTemplateDto, @AuthUser() user: IAuthUser) {
    return this.service.compileTemplate(id, dto, user.uid, !!user.roles?.includes('admin'))
  }

  @Get('templates/:id/versions')
  @Perm(docStudioPermissions.LIST)
  templateVersions(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.templateVersions(id, user.uid, !!user.roles?.includes('admin'))
  }

  @Get('templates/:id/download')
  @ApiOperation({ summary: '模板原件下载地址' })
  @Perm(docStudioPermissions.LIST)
  downloadTemplate(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.templateDownloadUrl(id, user.uid, !!user.roles?.includes('admin'))
  }

  @Patch('templates/:id')
  @ApiOperation({ summary: '更新模板元数据 / 启停' })
  @Perm(docStudioPermissions.SUBMIT)
  updateTemplate(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateDocTemplateDto, @AuthUser() user: IAuthUser) {
    return this.service.updateTemplate(id, dto, user.uid, !!user.roles?.includes('admin'))
  }

  @Delete('templates/:id')
  @ApiOperation({ summary: '删除模板（有文档引用时改为停用）' })
  @Perm(docStudioPermissions.SUBMIT)
  deleteTemplate(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.deleteTemplate(id, user.uid, !!user.roles?.includes('admin'))
  }

  // -------------------------------------------------------------------------
  // 素材
  // -------------------------------------------------------------------------

  @Post('materials')
  @Timeout(300 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传文档素材（单个文件，返回 objectKey）' })
  @Perm(docStudioPermissions.SUBMIT)
  async uploadMaterial(@Req() req: FastifyRequest, @AuthUser('uid') userId: number) {
    const file = await readMultipartFile(req, MAX_MATERIAL_BYTES)
    return this.service.uploadMaterial(file, userId)
  }

  @Post('materials/probe')
  @Timeout(30 * 1000)
  @ApiOperation({ summary: '探测素材对象是否存在（上传后回显用）' })
  @Perm(docStudioPermissions.SUBMIT)
  probeMaterial(@Body() dto: { object_key: string }, @AuthUser('uid') userId: number) {
    return this.service.probeMaterial(dto.object_key, userId)
  }

  // -------------------------------------------------------------------------
  // 文档生成
  // -------------------------------------------------------------------------

  @Post('documents')
  @Timeout(60 * 1000)
  @ApiOperation({ summary: '创建文档并提交 AI-FILE-GEN 工作流' })
  @Perm(docStudioPermissions.SUBMIT)
  createDocument(@Body() dto: CreateDocDocumentDto, @AuthUser('uid') userId: number) {
    return this.service.createDocument(dto, userId)
  }

  @Get('documents')
  @ApiOperation({ summary: '文档列表（分页+筛选）' })
  @Perm(docStudioPermissions.LIST)
  listDocuments(@Query() dto: ListDocDocumentsDto, @AuthUser() user: IAuthUser) {
    return this.service.listDocuments(user.uid, !!user.roles?.includes('admin'), dto)
  }

  @Get('documents/:id')
  @ApiOperation({ summary: '文档详情（含 docx 下载地址）' })
  @Perm(docStudioPermissions.LIST)
  getDocument(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.getDocument(id, user.uid, !!user.roles?.includes('admin'))
  }

  @Post('documents/:id/regenerate')
  @Timeout(60 * 1000)
  @ApiOperation({ summary: '重新生成文档（可携带编辑后的内容）' })
  @Perm(docStudioPermissions.SUBMIT)
  regenerate(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RegenerateDocDocumentDto,
    @AuthUser() user: IAuthUser,
  ) {
    return this.service.regenerate(id, dto, user.uid, !!user.roles?.includes('admin'))
  }

  @Delete('documents/:id')
  @ApiOperation({ summary: '删除文档' })
  @Perm(docStudioPermissions.SUBMIT)
  deleteDocument(@Param('id', ParseIntPipe) id: number, @AuthUser() user: IAuthUser) {
    return this.service.deleteDocument(id, user.uid, !!user.roles?.includes('admin'))
  }

  @Get('summary')
  @ApiOperation({ summary: '工作台摘要统计' })
  @Perm(docStudioPermissions.LIST)
  summary(@AuthUser() user: IAuthUser) {
    return this.service.summary(user.uid, !!user.roles?.includes('admin'))
  }
}
