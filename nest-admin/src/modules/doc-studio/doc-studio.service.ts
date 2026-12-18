import type { CompileDocTemplateDto, CreateDocDocumentDto, CreateDocTemplateDto, ListDocDocumentsDto, ListDocTemplatesDto, RegenerateDocDocumentDto, ReorderDocCategoryDto, SaveDocCategoryDto, UpdateDocTemplateDto } from './doc-studio.dto'
import { createHash, randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { decodeMetaValue, MinioService } from '../netdisk/storage/minio.service'
import { PiRunEntity } from '../pi-workflows/pi-run.entity'
import { DocDocumentEntity } from './doc-document.entity'
import { DocGenerationService } from './doc-generation.service'
import { readDocObject } from './doc-object-reader'
import { localizeDocReport } from './doc-report-i18n'
import { DOC_STUDIO_MATERIAL_UPLOAD_PATTERN, docStudioObjectKey, isOwnedTemplateKey } from './doc-storage'
import { DocTemplateCategoryEntity } from './doc-template-category.entity'
import { DocTemplateCompileExecutionEntity } from './doc-template-compile-execution.entity'
import { DocTemplateCompileWorkflowService } from './doc-template-compile-workflow.service'
import { DocTemplateCompilerService } from './doc-template-compiler.service'
import { DocTemplateVersionEntity } from './doc-template-version.entity'
import { DocTemplateEntity } from './doc-template.entity'

const MAX_TEMPLATE_BYTES = 30 * 1024 * 1024
const MAX_MATERIAL_BYTES = 100 * 1024 * 1024
const MATERIAL_EXTENSIONS = new Set(['.docx', '.pdf', '.xlsx', '.csv', '.pptx', '.txt', '.md', '.png', '.jpg', '.jpeg'])
const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')
function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
/** Business REST facade. Document execution is exclusively through the Node MCP contract. */
@Injectable()
export class DocStudioService {
  constructor(
    @InjectRepository(DocTemplateEntity) private readonly templates: Repository<DocTemplateEntity>,
    @InjectRepository(DocTemplateCategoryEntity) private readonly categories: Repository<DocTemplateCategoryEntity>,
    @InjectRepository(DocDocumentEntity) private readonly documents: Repository<DocDocumentEntity>,
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    @InjectRepository(DocTemplateVersionEntity) private readonly versions: Repository<DocTemplateVersionEntity>,
    @InjectRepository(DocTemplateCompileExecutionEntity) private readonly compileExecutions: Repository<DocTemplateCompileExecutionEntity>,
    private readonly minio: MinioService,
    private readonly compiler: DocTemplateCompilerService,
    private readonly compileWorkflow: DocTemplateCompileWorkflowService,
    private readonly generation: DocGenerationService,
  ) {}

  async uploadTemplate(file: { buffer: Buffer, fileName: string, mimetype: string }, userId: number) {
    if (!file.buffer.length || file.buffer.length > MAX_TEMPLATE_BYTES)
      throw new BadRequestException('模板为空或超过 30 MiB')
    if (extname(file.fileName).toLowerCase() !== '.docx')
      throw new BadRequestException('模板仅支持 DOCX')
    const objectKey = docStudioObjectKey('templates', userId, `${randomUUID()}.docx`)
    await this.minio.put(objectKey, file.buffer, file.buffer.length, {
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      userMetadata: { 'uploader-id': String(userId), 'original-name': file.fileName, 'sha256': sha256(file.buffer), 'doc-template': 'true' },
      ifNoneMatch: '*',
    })
    return { objectKey, fileName: file.fileName, fileSize: formatSize(file.buffer.length), size: file.buffer.length, hash: sha256(file.buffer), placeholders: [], writeTypes: {}, headings: [], docTitle: file.fileName.replace(/\.docx$/i, ''), paragraphCount: 0, tableCount: 0, warnings: ['原件已保存；模板结构解析、字段契约与试渲染由 AI-TEMPLATE-COMPILE 工作流执行。'] }
  }

  async createTemplate(dto: CreateDocTemplateDto, userId: number) {
    if (!isOwnedTemplateKey(dto.object_key, userId))
      throw new ForbiddenException('只能登记本人上传的模板')
    const stat = await this.minio.tryStat(dto.object_key)
    if (!stat || stat.metaData?.['uploader-id'] !== String(userId) || stat.size > MAX_TEMPLATE_BYTES)
      throw new BadRequestException('模板不存在或上传归属不匹配')
    const bytes = await readDocObject(this.minio, dto.object_key, MAX_TEMPLATE_BYTES)
    const digest = sha256(bytes)
    if (stat.metaData?.sha256 !== digest)
      throw new BadRequestException('模板上传完整性校验失败')
    const names = await this.categoryNames()
    const fileName = decodeMetaValue(stat.metaData?.['original-name']) || 'template.docx'
    const name = dto.name.trim().slice(0, 50)
    await this.assertTemplateNameAvailable(name)
    const saved = await this.templates.save(this.templates.create({
      name,
      category: names.includes(dto.category ?? '') ? dto.category! : names[0] ?? '其他',
      description: dto.description?.trim().slice(0, 200) ?? '',
      objectKey: dto.object_key,
      fileName: fileName.slice(0, 200),
      fileNameDetail: fileName.slice(0, 400),
      fileSize: bytes.length,
      hash: digest,
      placeholders: [],
      headings: [],
      writeTypes: {},
      addrMap: {},
      addrParams: [],
      enabled: false,
      status: 'disabled',
      version: 0,
      createdBy: userId,
      compileStatus: 'uncompiled',
      compiledVersionId: null,
      compileReport: null,
    }))
    return this.templateView(saved)
  }

  /**
   * 提交编制后立即返回异步任务标识；前端据此轮询，不把请求当作编制结果。
   */
  async compileTemplate(id: number, dto: CompileDocTemplateDto, userId: number, isAdmin: boolean) {
    const submitted = await this.compileWorkflow.submit(id, dto, userId, isAdmin)
    const view = await this.getTemplate(id, userId, isAdmin)
    return {
      ...view,
      runId: submitted.runId ?? view.compileRun?.runId ?? null,
      compileExecutionId: submitted.compileExecutionId ?? view.compileRun?.compileExecutionId ?? null,
      compileStage: submitted.compileStage ?? view.compileRun?.status ?? null,
      runStatus: submitted.runStatus ?? view.compileRun?.runStatus ?? null,
      compileStatus: view.compileStatus,
      compileReport: view.compileReport,
    }
  }

  async templateVersions(id: number, userId: number, isAdmin: boolean) {
    const template = await this.templates.findOne({ where: { id } })
    if (!template || (!isAdmin && template.createdBy !== userId && !(template.compileStatus === 'ready' && template.enabled)))
      throw new NotFoundException('模板不存在或无权查看')
    return (await this.compiler.versions(id)).map(version => ({ id: version.id, templateId: version.templateId, version: version.version, engineVersion: version.engineVersion, sourceHash: version.sourceHash, validation: version.validation, createdAt: version.createdAt }))
  }

  private async categoryNames() {
    const rows = await this.categories.find({ order: { sortOrder: 'ASC', id: 'ASC' } })
    return rows.map(row => row.name)
  }

  /** 模板名称查重：忽略首尾空白与大小写；编辑时用 excludeId 排除自身。 */
  private async assertTemplateNameAvailable(name: string, excludeId?: number) {
    const normalized = name.trim().toLowerCase()
    if (!normalized)
      throw new BadRequestException('请输入模板名称')
    const rows = await this.templates.find({ select: ['id', 'name'] })
    if (rows.some(row => row.id !== excludeId && (row.name ?? '').trim().toLowerCase() === normalized))
      throw new ConflictException(`模板名称「${name.trim()}」已存在，请更换名称`)
  }

  async listCategories() {
    const [names, templates] = await Promise.all([this.categoryNames(), this.templates.find()])
    return names.map(name => ({ name, templateCount: templates.filter(template => template.category === name).length }))
  }

  async saveCategory(dto: SaveDocCategoryDto) {
    const name = dto.name.trim().slice(0, 24)
    if (!name)
      throw new BadRequestException('请输入分类名称')
    const exists = await this.categories.findOne({ where: { name } })
    if (exists && exists.name !== dto.original)
      throw new BadRequestException('分类名称已存在')
    if (dto.original) {
      const current = await this.categories.findOne({ where: { name: dto.original } })
      if (!current)
        throw new NotFoundException('分类不存在')
      await this.categories.manager.transaction(async (manager) => {
        await manager.update(DocTemplateCategoryEntity, current.id, { name })
        await manager.update(DocTemplateEntity, { category: dto.original }, { category: name })
      })
      return { name, renamedFrom: dto.original }
    }
    await this.categories.save(this.categories.create({ name, sortOrder: Number(await this.categories.maximum('sortOrder') ?? 0) + 1 }))
    return { name, renamedFrom: null }
  }

  async removeCategory(name: string) {
    if (await this.templates.count({ where: { category: name } }))
      throw new BadRequestException('该分类仍有模板，请先调整模板分类')
    await this.categories.delete({ name })
    return { name }
  }

  async reorderCategory(dto: ReorderDocCategoryDto) {
    const rows = await this.categories.find({ order: { sortOrder: 'ASC', id: 'ASC' } })
    if (dto.name && typeof dto.offset === 'number') {
      const i = rows.findIndex(row => row.name === dto.name)
      if (i >= 0)
        rows.splice(Math.max(0, Math.min(rows.length - 1, i + dto.offset)), 0, rows.splice(i, 1)[0])
    }
    await this.categories.manager.transaction(async (manager) => {
      for (let i = 0; i < rows.length; i++) await manager.update(DocTemplateCategoryEntity, rows[i].id, { sortOrder: i })
    })
    return rows.map(row => row.name)
  }

  async listTemplates(userId: number, isAdmin: boolean, dto: ListDocTemplatesDto) {
    const qb = this.templates.createQueryBuilder('t').orderBy('t.createdAt', 'DESC').skip(((dto.page ?? 1) - 1) * (dto.pageSize ?? 20)).take(dto.pageSize ?? 20)
    if (!isAdmin)
      qb.andWhere('(t.createdBy = :userId OR (t.enabled = true AND t.compileStatus = :ready))', { userId, ready: 'ready' })
    if (dto.query)
      qb.andWhere('(t.name ILIKE :q OR t.description ILIKE :q)', { q: `%${dto.query}%` })
    if (dto.category)
      qb.andWhere('t.category = :category', { category: dto.category })
    if (dto.status && dto.status !== 'all')
      qb.andWhere('t.enabled = :enabled', { enabled: dto.status === 'enabled' })
    const [items, total] = await qb.getManyAndCount()
    for (let index = 0; index < items.length; index++) {
      items[index] = await this.compileWorkflow.refreshTemplate(items[index])
    }
    const compileRuns = await this.compileWorkflow.latestRunViews(items.map(item => item.id))
    return {
      items: items.map(item => ({ ...this.templateView(item), compileRun: compileRuns.get(item.id) ?? null })),
      total,
      page: dto.page ?? 1,
      pageSize: dto.pageSize ?? 20,
    }
  }

  async getTemplate(id: number, userId: number, isAdmin: boolean) {
    const found = await this.templates.findOne({ where: { id } })
    if (!found || (!isAdmin && found.createdBy !== userId && !(found.enabled && found.compileStatus === 'ready')))
      throw new NotFoundException('模板不存在或无权查看')
    const template = await this.compileWorkflow.refreshTemplate(found)
    const [version, compileRun] = await Promise.all([
      template.compiledVersionId ? this.versions.findOne({ where: { id: template.compiledVersionId } }) : Promise.resolve(null),
      this.compileWorkflow.latestRunView(template.id),
    ])
    return { ...this.templateView(template), objectKey: template.objectKey, contract: version?.contract ?? null, previewUrl: version?.previewObjectKey ? await this.minio.getDownloadUrl(version.previewObjectKey) : null, compileRun }
  }

  async templateDownloadUrl(id: number, userId: number, isAdmin: boolean) {
    const template = await this.templates.findOne({ where: { id } })
    if (!template || (!isAdmin && template.createdBy !== userId && !(template.enabled && template.compileStatus === 'ready')))
      throw new NotFoundException('模板不存在或无权查看')
    return { fileName: template.fileName || template.fileNameDetail, url: await this.minio.getDownloadUrl(template.objectKey) }
  }

  async updateTemplate(id: number, dto: UpdateDocTemplateDto, userId: number, isAdmin: boolean) {
    const template = await this.templates.findOne({ where: { id } })
    if (!template)
      throw new NotFoundException('模板不存在')
    if (!isAdmin && template.createdBy !== userId)
      throw new ForbiddenException('无权修改该模板')
    /** 是否替换了内容不同的原件；替换后回到未编制状态，重新编制通过才会产生新版本 */
    let replaced = false
    if (dto.object_key !== undefined) {
      if (template.compileStatus === 'compiling')
        throw new BadRequestException('模板正在编制，请等待编制结束后再替换文件')
      if (!isOwnedTemplateKey(dto.object_key, userId))
        throw new ForbiddenException('只能使用本人上传的模板文件')
      const stat = await this.minio.tryStat(dto.object_key)
      if (!stat || stat.metaData?.['uploader-id'] !== String(userId) || stat.size > MAX_TEMPLATE_BYTES)
        throw new BadRequestException('模板文件不存在或上传归属不匹配')
      const bytes = await readDocObject(this.minio, dto.object_key, MAX_TEMPLATE_BYTES)
      const digest = sha256(bytes)
      if (stat.metaData?.sha256 !== digest)
        throw new BadRequestException('模板上传完整性校验失败')
      // 内容一致视为未替换：避免同文件重复编制产生无意义的新版本
      if (digest !== template.hash) {
        const fileName = decodeMetaValue(stat.metaData?.['original-name']) || 'template.docx'
        template.objectKey = dto.object_key
        template.fileName = fileName.slice(0, 200)
        template.fileNameDetail = fileName.slice(0, 400)
        template.fileSize = bytes.length
        template.hash = digest
        template.placeholders = []
        template.headings = []
        template.writeTypes = {}
        template.compileStatus = 'uncompiled'
        template.compiledVersionId = null
        template.compileReport = null
        // 新原件未经编制验收，禁用直至验收通过
        template.enabled = false
        template.status = 'disabled'
        replaced = true
      }
    }
    if (dto.name !== undefined) {
      const nextName = dto.name.trim().slice(0, 50)
      if (nextName !== template.name)
        await this.assertTemplateNameAvailable(nextName, template.id)
      template.name = nextName
    }
    if (dto.description !== undefined)
      template.description = dto.description.trim().slice(0, 200)
    if (dto.category !== undefined) {
      if (!(await this.categoryNames()).includes(dto.category))
        throw new BadRequestException('分类不存在')
      template.category = dto.category
    }
    if (dto.status !== undefined) {
      if (dto.status === 'enabled' && template.compileStatus !== 'ready')
        throw new BadRequestException('模板须先通过编制验收')
      template.enabled = dto.status === 'enabled'
      template.status = dto.status
    }
    await this.templates.save(template)
    return { ...this.templateView(template), replaced, compileStatus: template.compileStatus }
  }

  async deleteTemplate(id: number, userId: number, isAdmin: boolean) {
    const template = await this.templates.findOne({ where: { id } })
    if (!template)
      throw new NotFoundException('模板不存在')
    if (!isAdmin && template.createdBy !== userId)
      throw new ForbiddenException('无权删除该模板')
    if (template.compileStatus === 'compiling')
      throw new BadRequestException('模板编制任务正在运行，结束后再删除')
    // 文档引用是硬保护：已有生成文档时只停用，保留模板与版本以维持追溯。
    if (await this.documents.count({ where: { templateId: id } })) {
      await this.templates.update(id, { enabled: false, status: 'disabled' })
      return { id, disabled: true, message: '模板已有文档引用，已停用并保留追溯记录' }
    }
    const versions = await this.versions.find({ where: { templateId: id } })
    const objectKeys = new Set([template.objectKey, ...versions.map(v => v.previewObjectKey).filter((key): key is string => !!key)])
    for (const key of objectKeys) {
      await this.minio.remove(key)
    }
    await this.versions.delete({ templateId: id })
    await this.compileExecutions.delete({ templateId: id })
    await this.templates.delete(id)
    return { id, disabled: false }
  }

  private templateView(template: DocTemplateEntity) {
    return { id: template.id, name: template.name, category: template.category, description: template.description, fileName: template.fileName || template.fileNameDetail, fileSize: formatSize(template.fileSize), size: template.fileSize, hash: template.hash, status: template.enabled ? 'enabled' : 'disabled', version: template.version, placeholders: template.placeholders ?? [], placeholderCount: template.placeholders?.length ?? 0, writeTypes: template.writeTypes ?? {}, headings: template.headings ?? [], compileStatus: template.compileStatus, compiledVersionId: template.compiledVersionId, compileReport: localizeDocReport(template.compileReport), createdBy: template.createdBy, createdAt: template.createdAt, updatedAt: template.updatedAt }
  }

  async uploadMaterial(file: { buffer: Buffer, fileName: string, mimetype: string }, userId: number) {
    if (!file.buffer.length || file.buffer.length > MAX_MATERIAL_BYTES)
      throw new BadRequestException('素材为空或超过 100 MiB')
    const extension = extname(file.fileName).toLowerCase()
    if (!MATERIAL_EXTENSIONS.has(extension))
      throw new BadRequestException('素材格式不支持，请提供 DOCX/PDF/XLSX/CSV/PPTX/TXT/MD 或图片')
    const key = docStudioObjectKey('materials', userId, `${randomUUID()}${extension}`)
    await this.minio.put(key, file.buffer, file.buffer.length, { ifNoneMatch: '*', userMetadata: {
      'uploader-id': String(userId),
      'doc-material': 'true',
      'original-name': file.fileName,
      'sha256': sha256(file.buffer),
    } })
    return { objectKey: key, fileName: file.fileName, size: file.buffer.length, fileSize: formatSize(file.buffer.length), mediaType: extension.slice(1) }
  }

  async probeMaterial(objectKey: string, userId: number) {
    const match = typeof objectKey === 'string' ? DOC_STUDIO_MATERIAL_UPLOAD_PATTERN.exec(objectKey) : null
    if (!match || Number(match[1]) !== userId)
      throw new ForbiddenException('素材引用不合法')
    const stat = await this.minio.tryStat(objectKey)
    if (!stat)
      return null
    if (stat.metaData?.['uploader-id'] !== String(userId))
      throw new ForbiddenException('素材归属不匹配')
    return { objectKey, fileName: decodeMetaValue(stat.metaData?.['original-name']) || objectKey.split('/').pop(), size: stat.size, fileSize: formatSize(stat.size), mediaType: match[2] }
  }

  createDocument(dto: CreateDocDocumentDto, userId: number) { return this.generation.create(dto, userId) }
  regenerate(id: number, dto: RegenerateDocDocumentDto, userId: number, isAdmin: boolean) { return this.generation.regenerate(id, dto, userId, isAdmin) }

  async listDocuments(userId: number, isAdmin: boolean, dto: ListDocDocumentsDto) {
    const qb = this.documents.createQueryBuilder('d').orderBy('d.createdAt', 'DESC').skip(((dto.page ?? 1) - 1) * (dto.pageSize ?? 20)).take(dto.pageSize ?? 20)
    if (!isAdmin)
      qb.where('d.created_by = :userId', { userId })
    if (dto.query)
      qb.andWhere('d.name ILIKE :q', { q: `%${dto.query}%` })
    if (dto.status && dto.status !== 'all') {
      // 支持逗号分隔的状态集合（前端「生成中/待处理」是多个原始状态的聚合口径）
      const statuses = dto.status.split(',').map(item => item.trim()).filter(Boolean)
      if (statuses.length === 1)
        qb.andWhere('d.status = :status', { status: statuses[0] })
      else if (statuses.length > 1)
        qb.andWhere('d.status IN (:...statuses)', { statuses })
    }
    if (dto.category)
      qb.andWhere('d.template_snapshot->>\'category\' = :category', { category: dto.category })
    if (dto.templateId)
      qb.andWhere('d.template_id = :templateId', { templateId: dto.templateId })
    const [items, total] = await qb.getManyAndCount()
    await this.refreshDocuments(items)
    return { items: items.map(item => this.documentView(item)), total, page: dto.page ?? 1, pageSize: dto.pageSize ?? 20 }
  }

  async getDocument(id: number, userId: number, isAdmin: boolean) {
    const found = await this.documents.findOne({ where: { id } })
    if (!found)
      throw new NotFoundException('文档不存在')
    if (!isAdmin && found.createdBy !== userId)
      throw new ForbiddenException('无权查看该文档')
    const document = await this.refreshDocument(found)
    const downloadable = document.status === 'done' && document.validation?.passed === true && !!document.docxObjectKey
    const fileName = document.docxFileName || `${document.name.slice(0, 80)}.docx`
    const docxUrl = downloadable
      ? await this.minio.getDownloadUrl(document.docxObjectKey!, { filename: fileName })
      : null
    return { ...this.documentView(document), docxUrl, downloadable }
  }

  /**
   * 刷新只以 activeExecutionId 为条件写回：
   * 并发重新生成换了批次时，旧批次的刷新结果不会覆盖新任务。
   */
  private async refreshDocument(document: DocDocumentEntity): Promise<DocDocumentEntity> {
    const activeExecutionId = document.activeExecutionId
    if (!activeExecutionId)
      return document
    const patch = await this.generation.refresh(document)
    if (!patch)
      return document
    const applied = await this.documents.update({ id: document.id, activeExecutionId }, patch)
    if (applied.affected) {
      Object.assign(document, patch)
      return document
    }
    return await this.documents.findOne({ where: { id: document.id } }) ?? document
  }

  private async refreshDocuments(documents: DocDocumentEntity[]) {
    for (let index = 0; index < documents.length; index++)
      documents[index] = await this.refreshDocument(documents[index])
  }

  async deleteDocument(id: number, userId: number, isAdmin: boolean) {
    const document = await this.documents.findOne({ where: { id } })
    if (!document)
      throw new NotFoundException('文档不存在')
    if (!isAdmin && document.createdBy !== userId)
      throw new ForbiddenException('无权删除该文档')
    if (document.runId) {
      const run = await this.runs.findOne({ where: { id: document.runId } })
      if (run && ['queued', 'running', 'recovering', 'interrupted'].includes(run.status))
        throw new BadRequestException('任务尚未结束')
    }
    // Execution records and objects are retained for audit; deleting the visible task never erases evidence.
    await this.documents.delete(id)
    return { id }
  }

  async summary(userId: number, isAdmin: boolean) {
    const documents = await this.documents.find({ where: isAdmin ? {} : { createdBy: userId } })
    return { totalDocuments: documents.length, doneDocuments: documents.filter(item => item.status === 'done').length, failedDocuments: documents.filter(item => ['failed', 'validation_failed'].includes(item.status)).length, activeDocuments: documents.filter(item => ['queued', 'running', 'recovering'].includes(item.status)).length, totalTemplates: await this.templates.count({ where: { compileStatus: 'ready', enabled: true } }) }
  }

  private documentView(document: DocDocumentEntity) {
    const snapshot = document.templateSnapshot as { name?: string, category?: string, version?: number }
    return { id: document.id, runId: document.runId, title: document.name, templateId: document.templateId, templateVersionId: document.templateVersionId, templateName: snapshot.name ?? '', templateCategory: snapshot.category ?? '', templateVersion: snapshot.version ?? 0, instruction: document.notes, fields: document.fields ?? {}, materials: (document.materials ?? []).map(item => ({ objectKey: item.objectKey, fileName: item.name, size: item.size, mediaType: item.mediaType })), status: document.status, stage: document.stage, error: document.errorMessage || null, docxFileName: document.docxFileName, docxSize: document.docxSize, docxSizeLabel: formatSize(document.docxSize), summary: document.summary, validation: document.validation, outputHash: document.outputHash, createdBy: document.createdBy, createdAt: document.createdAt, updatedAt: document.updatedAt }
  }
}
