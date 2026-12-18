import type { FastifyReply, FastifyRequest } from 'fastify'
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { Perm } from '~/modules/auth/decorators/permission.decorator'

import { businessReferenceDataPermissions, EXPORT_HTTP_TIMEOUT_MS, MAX_FILE_BYTES } from './business-reference-data.constant'
import {
  BatchRowsDto,
  CreateReferenceTableDto,
  CreateRowDto,
  ImportQueryDto,
  ListReferenceTableDto,
  ListRowHistoryDto,
  ListRowsDto,
  UpdateColumnDto,
  UpdateColumnsBatchDto,
  UpdateReferenceTableDto,
  UpdateRowDto,
} from './dto/business-reference-data.dto'
import { ParseReferenceIdPipe } from './lib/reference-id'
import { ReferenceColumnService } from './services/column.service'
import { ImportFile, ReferenceImportService } from './services/import.service'
import { ReferenceQueryService } from './services/query.service'
import { ReferenceTableService } from './services/reference-table.service'
import { ReferenceRowService } from './services/row.service'
import { ReferenceTagService } from './services/tag.service'

@ApiTags('System - 基础数据表')
@ApiSecurityAuth()
@Controller('system/business-reference-data')
export class BusinessReferenceDataController {
  constructor(
    private readonly sources: ReferenceTableService,
    private readonly imports: ReferenceImportService,
    private readonly columns: ReferenceColumnService,
    private readonly rows: ReferenceRowService,
    private readonly query: ReferenceQueryService,
    private readonly tags: ReferenceTagService,
  ) {}

  // ---------------------------------------------------------------------------
  // 标签联想（必须声明在 :id 之前）
  // ---------------------------------------------------------------------------

  @Get('tags')
  @ApiOperation({ summary: '标签联想：高频优先，其次最近使用' })
  @Perm(businessReferenceDataPermissions.LIST)
  suggestTags(@Query('keyword') keyword?: string, @Query('limit') limit?: string) {
    return this.tags.suggest(keyword, Number(limit) || 20)
  }

  // ---------------------------------------------------------------------------
  // 基础数据表
  // ---------------------------------------------------------------------------

  @Get()
  @ApiOperation({ summary: '基础数据表列表（按名称搜索，可按标签精确筛选）' })
  @Perm(businessReferenceDataPermissions.LIST)
  list(@Query() dto: ListReferenceTableDto) {
    return this.sources.list(dto)
  }

  @Get(':id')
  @ApiOperation({ summary: '基础数据表详情（含当前列定义）' })
  @Perm(businessReferenceDataPermissions.LIST)
  detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.sources.detail(id)
  }

  @Post()
  @ApiOperation({ summary: '旧创建入口：拒绝无列创建，请使用文件导入' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  create(@Body() dto: CreateReferenceTableDto, @AuthUser('uid') uid: number) {
    return this.sources.create(dto, uid)
  }

  @Patch(':id')
  @ApiOperation({ summary: '修改名称/描述/标签' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateReferenceTableDto, @AuthUser('uid') uid: number) {
    return this.sources.updateMeta(id, dto, uid)
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除基础数据表（软删除）' })
  @Perm(businessReferenceDataPermissions.DELETE)
  remove(@Param('id', new ParseUUIDPipe()) id: string, @AuthUser('uid') uid: number) {
    return this.sources.remove(id, uid)
  }

  @Post('import')
  @Timeout(120 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '导入新基础数据表（dryRun=true 只预览不落库）' })
  @Perm(businessReferenceDataPermissions.IMPORT)
  async importNew(
    @Req() req: FastifyRequest,
    @Query() dto: ImportQueryDto,
    @AuthUser('uid') uid: number,
  ) {
    const file = await readMultipartFile(req)
    return this.imports.importNew({
      name: dto.name,
      description: dto.description,
      tags: dto.tags ? dto.tags.split(',').map(tag => tag.trim()).filter(Boolean) : undefined,
    }, {
      ...file,
      sheetName: dto.sheetName,
      dryRun: isTrue(dto.dryRun),
      remark: dto.remark,
      excludeColumns: parseExcludeColumns(dto.excludeColumns),
      operatorId: uid,
    })
  }

  @Post(':id/import')
  @Timeout(120 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '重新导入：以上传文件替换当前数据（dryRun=true 只预览差异）' })
  @Perm(businessReferenceDataPermissions.IMPORT)
  async reimport(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: FastifyRequest,
    @Query() dto: ImportQueryDto,
    @AuthUser('uid') uid: number,
  ) {
    const file = await readMultipartFile(req)
    return this.imports.reimport(id, {
      ...file,
      sheetName: dto.sheetName,
      dryRun: isTrue(dto.dryRun),
      remark: dto.remark,
      includeIncremental: dto.includeIncremental === undefined ? true : isTrue(dto.includeIncremental),
      operatorId: uid,
    })
  }

  @Post(':id/append')
  @Timeout(120 * 1000)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '追加数据：追加到当前表（dryRun=true 只预览）' })
  @Perm(businessReferenceDataPermissions.IMPORT)
  async append(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: FastifyRequest,
    @Query() dto: ImportQueryDto,
    @AuthUser('uid') uid: number,
  ) {
    const file = await readMultipartFile(req)
    return this.imports.append(id, {
      ...file,
      sheetName: dto.sheetName,
      dryRun: isTrue(dto.dryRun),
      remark: dto.remark,
      operatorId: uid,
    })
  }

  // ---------------------------------------------------------------------------
  // 列
  // ---------------------------------------------------------------------------

  @Post(':id/restore')
  @ApiOperation({ summary: '恢复已删除的数据源及其最后一个删除批次' })
  @Perm(businessReferenceDataPermissions.IMPORT)
  @Timeout(120_000)
  restoreSource(@Param('id', new ParseUUIDPipe()) id: string, @AuthUser('uid') uid: number) {
    return this.sources.restore(id, uid)
  }

  @Get(':id/columns')
  @ApiOperation({ summary: '列定义列表' })
  @Perm(businessReferenceDataPermissions.LIST)
  listColumns(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.columns.list(id)
  }

  @Patch(':id/columns')
  @ApiOperation({ summary: '批量切换有效列（一次提交多个开关）' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  updateColumns(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateColumnsBatchDto,
  ) {
    return this.columns.updateActiveBatch(id, dto.changes ?? [])
  }

  @Patch(':id/columns/:columnId')
  @ApiOperation({ summary: '设置有效列 / 修改列名' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  updateColumn(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('columnId', ParseReferenceIdPipe) columnId: string,
    @Body() dto: UpdateColumnDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.columns.updateColumn(id, columnId, dto, uid)
  }

  // ---------------------------------------------------------------------------
  // 数据行
  // ---------------------------------------------------------------------------

  @Get(':id/rows')
  @ApiOperation({ summary: '当前数据行（分页）' })
  @Perm(businessReferenceDataPermissions.LIST)
  listRows(@Param('id', new ParseUUIDPipe()) id: string, @Query() dto: ListRowsDto) {
    return this.rows.list(id, dto)
  }

  @Post(':id/rows')
  @ApiOperation({ summary: '手动新增数据行' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  addRow(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CreateRowDto, @AuthUser('uid') uid: number) {
    return this.rows.add(id, dto.cells, uid)
  }

  @Patch(':id/rows/:rowId')
  @ApiOperation({ summary: '修改单元格（记录为人工改动）' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  updateRow(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('rowId', ParseReferenceIdPipe) rowId: string,
    @Body() dto: UpdateRowDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.rows.update(id, rowId, dto, uid)
  }

  @Delete(':id/rows/:rowId')
  @ApiOperation({ summary: '删除数据行' })
  @Perm(businessReferenceDataPermissions.DELETE)
  deleteRow(@Param('id', new ParseUUIDPipe()) id: string, @Param('rowId', ParseReferenceIdPipe) rowId: string, @AuthUser('uid') uid: number) {
    return this.rows.remove(id, rowId, uid)
  }

  @Post(':id/rows/batch')
  @ApiOperation({ summary: '批量删除数据行' })
  @Perm(businessReferenceDataPermissions.DELETE)
  batchRows(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: BatchRowsDto, @AuthUser('uid') uid: number) {
    return this.rows.batchRemove(id, dto.ids, uid)
  }

  @Get(':id/row-history')
  @ApiOperation({ summary: '查询基础数据表的行历史' })
  @Perm(businessReferenceDataPermissions.LIST)
  listRowHistory(@Param('id', new ParseUUIDPipe()) id: string, @Query() dto: ListRowHistoryDto) {
    return this.rows.listHistory(id, dto)
  }

  @Post(':id/row-history/rows/:historyId/restore')
  @ApiOperation({ summary: '恢复一条历史行' })
  @Perm(businessReferenceDataPermissions.UPDATE)
  restoreHistoryRow(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('historyId', ParseReferenceIdPipe) historyId: string,
    @AuthUser('uid') uid: number,
  ) {
    return this.rows.restoreHistory(id, { historyId }, uid)
  }

  @Post(':id/row-history/batches/:batchId/restore')
  @ApiOperation({ summary: '恢复整批历史行并归档当前数据' })
  @Perm(businessReferenceDataPermissions.IMPORT)
  @Timeout(120_000)
  restoreHistoryBatch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @AuthUser('uid') uid: number,
  ) {
    return this.rows.restoreHistory(id, { batchId }, uid)
  }

  // ---------------------------------------------------------------------------
  // 导出
  // ---------------------------------------------------------------------------

  @Get(':id/export/business')
  @Timeout(EXPORT_HTTP_TIMEOUT_MS)
  @Perm(businessReferenceDataPermissions.EXPORT)
  @ApiOperation({ summary: '业务导出：固定只含有效列，format=csv 时流式返回' })
  exportBusiness(@Param('id', new ParseUUIDPipe()) id: string, @Query('format') format: string, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.exportForPurpose(id, 'active', format, reply)
  }

  @Get(':id/export/maintenance')
  @Timeout(EXPORT_HTTP_TIMEOUT_MS)
  @Perm(businessReferenceDataPermissions.EXPORT)
  @ApiOperation({ summary: '维护表格：全部未删除列，可修改后重新导入' })
  exportMaintenance(@Param('id', new ParseUUIDPipe()) id: string, @Query('format') format: string, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.exportForPurpose(id, 'all', format, reply)
  }

  private async exportForPurpose(id: string, scope: string, format: string, reply: FastifyReply) {
    if (format !== 'csv')
      return this.query.exportMatrix(id, scope)
    const { fileName, stream } = await this.query.exportCsvStream(id, scope)
    reply.header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
    return reply.send(stream)
  }

  @Get(':id/export')
  @Timeout(EXPORT_HTTP_TIMEOUT_MS)
  @ApiOperation({ summary: '导出矩阵（scope=active 只含有效列）' })
  @Perm(businessReferenceDataPermissions.EXPORT)
  export(@Param('id', new ParseUUIDPipe()) id: string, @Query('scope') scope?: string) {
    return this.query.exportMatrix(id, scope === 'all' ? 'all' : 'active')
  }

  @Get(':id/export/csv')
  @Timeout(EXPORT_HTTP_TIMEOUT_MS)
  @ApiOperation({ summary: '流式导出 CSV（大表推荐，内存占用与表大小无关）' })
  @Perm(businessReferenceDataPermissions.EXPORT)
  async exportCsv(@Param('id', new ParseUUIDPipe()) id: string, @Query('scope') scope: string | undefined, @Res() reply: FastifyReply) {
    const { fileName, stream } = await this.query.exportCsvStream(id, scope === 'all' ? 'all' : 'active')
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
    return reply.send(stream)
  }
}

function isTrue(value?: string) {
  return value === 'true' || value === '1'
}

/** excludeColumns 用 JSON 数组传输：表头文本本身可能含逗号，逗号分隔会误拆 */
function parseExcludeColumns(raw?: string): string[] {
  if (!raw)
    return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && !!item.trim()) : []
  }
  catch {
    return []
  }
}

/** 读取 multipart 单文件并聚合到内存（上限见 MAX_FILE_BYTES） */
async function readMultipartFile(req: FastifyRequest): Promise<ImportFile> {
  if (!req.isMultipart())
    throw new BadRequestException('Request is not multipart')

  const file = await req.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } })
  if (!file)
    throw new BadRequestException('缺少待导入的文件')

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of file.file) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer)
    size += bytes.length
    if (size > MAX_FILE_BYTES)
      throw new BadRequestException(`文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB 上限`)
    chunks.push(bytes)
  }
  // busboy 超限时只截断不报错，不显式检查会把半个 zip 交给解析器
  if (file.file.truncated)
    throw new BadRequestException(`文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB 上限`)
  if (!size)
    throw new BadRequestException('文件为空')

  return {
    buffer: Buffer.concat(chunks),
    fileName: file.filename || '',
    mimetype: file.mimetype || '',
  }
}
