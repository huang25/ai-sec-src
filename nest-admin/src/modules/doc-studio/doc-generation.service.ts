import type { CreateDocDocumentDto } from './doc-studio.dto'
import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { decodeMetaValue, MinioService } from '../netdisk/storage/minio.service'
import { PiRunEntity, PiRunStatus } from '../pi-workflows/pi-run.entity'
import { PiWorkflowService } from '../pi-workflows/pi-workflow.service'
import { DocDocumentEntity, DocMaterial } from './doc-document.entity'
import { DocExecutionEntity } from './doc-execution.entity'
import { documentHash } from './doc-hash'
import { readDocObject } from './doc-object-reader'
import { DOC_STUDIO_MATERIAL_UPLOAD_PATTERN } from './doc-storage'
import { DocTemplateVersionEntity } from './doc-template-version.entity'
import { DocTemplateEntity } from './doc-template.entity'

export const DOC_WORKFLOW_NAME = 'AI-FILE-GEN'
const ACTIVE = ['queued', 'running', 'interrupted', 'recovering']
/** 提交后长时间没有 runId，视为提交环节中断（进程崩溃等），查询时收敛为失败。 */
const SUBMISSION_GRACE_MS = 5 * 60 * 1000
function sameValue(a: unknown, b: unknown) {
  return a === b
    || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))
}
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

@Injectable()
export class DocGenerationService {
  constructor(
    @InjectRepository(DocTemplateEntity) private readonly templates: Repository<DocTemplateEntity>,
    @InjectRepository(DocTemplateVersionEntity) private readonly versions: Repository<DocTemplateVersionEntity>,
    @InjectRepository(DocDocumentEntity) private readonly documents: Repository<DocDocumentEntity>,
    @InjectRepository(DocExecutionEntity) private readonly executions: Repository<DocExecutionEntity>,
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    private readonly minio: MinioService,
    private readonly workflows: PiWorkflowService,
  ) {}

  private fields(raw: Record<string, unknown> = {}) {
    const fields: Record<string, string> = {}
    if (Object.keys(raw).length > 500)
      throw new BadRequestException('填写字段过多')
    for (const [key, value] of Object.entries(raw)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key) || key.length > 200
        || typeof value !== 'string' || value.length > 20000) {
        throw new BadRequestException('字段名称或内容格式错误')
      }
      if (value.trim())
        fields[key] = value
    }
    return fields
  }

  private async materials(keys: string[], userId: number): Promise<DocMaterial[]> {
    const unique = [...new Set(keys)]
    if (unique.length > 30)
      throw new BadRequestException('素材最多 30 个')
    const materials: DocMaterial[] = []
    let total = 0
    for (const key of unique) {
      const match = DOC_STUDIO_MATERIAL_UPLOAD_PATTERN.exec(key)
      if (!match || Number(match[1]) !== userId)
        throw new ForbiddenException('素材引用不合法或不属于当前用户')
      const stat = await this.minio.tryStat(key)
      if (!stat || stat.metaData?.['uploader-id'] !== String(userId))
        throw new ForbiddenException('素材不存在或缺少上传归属凭据')
      total += stat.size
      if (stat.size > 100 * 1024 * 1024 || total > 100 * 1024 * 1024)
        throw new BadRequestException('素材合计不能超过 100 MiB')
      const bytes = await readDocObject(this.minio, key, 100 * 1024 * 1024)
      if (bytes.length !== stat.size)
        throw new ConflictException('素材在提交过程中发生变化')
      materials.push({ id: `M${String(materials.length + 1).padStart(3, '0')}`, name: decodeMetaValue(stat.metaData?.['original-name']) || key.split('/').pop()!, size: bytes.length, hash: sha256(bytes), objectKey: key, mediaType: match[2] })
    }
    return materials
  }

  async create(dto: CreateDocDocumentDto, userId: number, existingDocumentId?: number) {
    if (dto.autoStart === false)
      throw new BadRequestException('文档生成采用自动执行，不支持挂起草稿')
    const title = dto.title?.trim()
    if (!title || title.length > 200)
      throw new BadRequestException('请输入 1–200 字文档名称')
    const fields = this.fields(dto.fields)
    const keys = [...new Set(dto.materialKeys ?? [])]
    const requestHash = documentHash({ title, templateId: dto.templateId, templateVersionId: dto.templateVersionId ?? null, fields, instruction: dto.instruction ?? '', materialKeys: keys, existingDocumentId: existingDocumentId ?? null })
    // The business idempotency lock runs BEFORE uploads, task insertion and PI submission.
    const execution = await this.executions.manager.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`doc-submit:${userId}:${dto.idempotency_key}`])
      const prior = await manager.findOne(DocExecutionEntity, { where: { createdBy: userId, requestKey: dto.idempotency_key } })
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictException('幂等键已用于其他内容，请使用新请求标识')
        return prior
      }
      const template = await manager.findOne(DocTemplateEntity, { where: { id: dto.templateId } })
      if (!template || !template.enabled || template.compileStatus !== 'ready' || !template.compiledVersionId)
        throw new BadRequestException('请选择已编制并启用的模板')
      const version = await manager.findOne(DocTemplateVersionEntity, { where: { id: dto.templateVersionId ?? template.compiledVersionId, templateId: template.id } })
      if (!version || !version.validation?.passed)
        throw new BadRequestException('模板版本不可用')
      for (const key of Object.keys(fields)) {
        const field = version.contract.fields.find(item => item.key === key)
        if (!field || field.policy === 'manual')
          throw new BadRequestException(`字段 ${key} 不可由用户自动填写`)
      }
      if (!keys.length && !Object.keys(fields).length)
        throw new BadRequestException('请提供素材或模板字段内容')
      const materials = await this.materials(keys, userId)
      let document: DocDocumentEntity
      if (existingDocumentId) {
        document = await manager.findOne(DocDocumentEntity, { where: { id: existingDocumentId }, lock: { mode: 'pessimistic_write' } })
        if (!document || document.createdBy !== userId)
          throw new ForbiddenException('无权重新生成该文档')
        // 旧批次仍在提交/执行时不能被新批次替换，否则两个写入者会争同一条 docx。
        if (document.activeExecutionId) {
          const previous = await manager.findOne(DocExecutionEntity, { where: { id: document.activeExecutionId } })
          if (previous && ['queued', 'running'].includes(previous.status))
            throw new ConflictException('上一次执行仍在提交或运行中，请等待结束后再重新生成')
        }
        if (document.runId) {
          const previousRun = await manager.findOne(PiRunEntity, { where: { id: document.runId } })
          if (previousRun && [PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.INTERRUPTED, PiRunStatus.RECOVERING].includes(previousRun.status))
            throw new ConflictException('当前任务尚未结束')
        }
      }
      else {
        document = manager.create(DocDocumentEntity, { createdBy: userId })
      }
      Object.assign(document, {
        name: title,
        templateId: template.id,
        templateVersionId: version.id,
        templateSnapshot: { id: template.id, name: template.name, category: template.category, version: version.version, templateVersionId: version.id, hash: version.sourceHash, contractHash: version.contract.contractHash, engineVersion: version.engineVersion, headings: version.contract.headings },
        materials,
        fields,
        notes: dto.instruction ?? '',
        status: 'queued',
        stage: 'queued',
        runId: null,
        result: null,
        errorMessage: '',
        docxObjectKey: null,
        docxFileName: '',
        docxSize: 0,
        summary: null,
        validation: null,
        outputHash: null,
        materialResourceIds: [],
      })
      document = await manager.save(document)
      const input = { title, instruction: dto.instruction ?? '', fields }
      const created = await manager.save(manager.create(DocExecutionEntity, {
        documentId: document.id,
        templateVersionId: version.id,
        createdBy: userId,
        requestKey: dto.idempotency_key,
        requestHash,
        inputHash: documentHash({ input, materials, contractHash: version.contract.contractHash }),
        input,
        materials,
        runId: null,
        status: 'queued',
        stage: 'queued',
        content: null,
        validation: null,
        extractionRef: null,
        outputObjectKey: null,
        outputHash: null,
        outputSize: 0,
        contentHash: null,
        error: '',
      }))
      await manager.update(DocDocumentEntity, document.id, { activeExecutionId: created.id })
      return created
    })
    return this.dispatch(execution)
  }

  /**
   * 提交 PI 工作流。只有当前活动批次可以提交；提交失败必须落库失败原因，
   * 同一幂等键重试复用同一批次和同一 PI idempotency_key，不会重复建文档或运行。
   */
  private async dispatch(execution: DocExecutionEntity) {
    if (execution.runId)
      return { id: execution.documentId, runId: execution.runId, status: execution.status, stage: execution.stage, error: execution.error || null }
    if (execution.status !== 'queued' && execution.status !== 'failed')
      return { id: execution.documentId, runId: null, status: execution.status, stage: execution.stage, error: execution.error || null }

    const current = await this.documents.findOne({ where: { id: execution.documentId, activeExecutionId: execution.id } })
    if (!current)
      throw new ConflictException('此执行批次已被替代')
    if (execution.status === 'failed') {
      // 允许安全重试：保留批次与 request_key，PI 的幂等键不变。
      const reset = await this.executions.update({ id: execution.id, runId: IsNull(), status: 'failed' }, {
        status: 'queued',
        stage: 'queued',
        error: '',
      })
      if (reset.affected !== 1)
        throw new ConflictException('此执行批次状态已变化，请刷新文档状态')
      await this.documents.update({ id: execution.documentId, activeExecutionId: execution.id }, {
        status: 'queued',
        stage: 'queued',
        errorMessage: '',
      })
    }

    try {
      const run = await this.workflows.submit({
        workflow: DOC_WORKFLOW_NAME,
        task: `自动按已编制模板生成文档。当前执行批次 ${execution.id}。先调用 get_template_contract 读取服务端绑定的模板、用户要求和素材；只能调用授权文档MCP工具，不执行Python或临时修改模板。缺少必填信息时返回needs_input并结束，不等待用户。最终调用 report_result，artifacts=[]，data.documentResult.resultId 为 render_document 返回的 resultId。`,
        idempotency_key: `doc-exec:${execution.id}`,
        resource_ids: [],
        allow_output_export: false,
      }, execution.createdBy, { documentExecutionId: execution.id })
      await this.executions.update({ id: execution.id, runId: IsNull() }, { runId: run.id })
      await this.documents.update({ id: execution.documentId, activeExecutionId: execution.id }, { runId: run.id, status: 'queued', stage: 'queued', errorMessage: '' })
      return { id: execution.documentId, runId: run.id, status: 'queued', stage: 'queued', error: null }
    }
    catch (error) {
      // 运行已经创建、只是后续回写失败：不能判成提交失败，由执行批次的状态继续推进。
      const bound = await this.executions.findOne({ where: { id: execution.id } })
      if (bound?.runId) {
        await this.documents.update({ id: execution.documentId, activeExecutionId: execution.id }, {
          runId: bound.runId,
          status: 'queued',
          stage: 'queued',
          errorMessage: '',
        })
        return { id: execution.documentId, runId: bound.runId, status: 'queued', stage: 'queued', error: null }
      }
      const message = (error instanceof Error ? error.message : '工作流提交失败').slice(0, 400)
      await this.executions.update({ id: execution.id, runId: IsNull() }, { status: 'failed', stage: 'failed', error: message })
      await this.documents.update({ id: execution.documentId, activeExecutionId: execution.id }, {
        status: 'failed',
        stage: 'failed',
        errorMessage: `工作流提交失败：${message}`,
      })
      throw error
    }
  }

  async regenerate(id: number, dto: any, userId: number, isAdmin: boolean) {
    const document = await this.documents.findOne({ where: { id } })
    if (!document)
      throw new NotFoundException('文档不存在')
    if (!isAdmin && document.createdBy !== userId)
      throw new ForbiddenException('无权操作该文档')
    // Admins may inspect others' outputs, but generation always runs as the input owner.
    if (document.createdBy !== userId)
      throw new ForbiddenException('请由素材所属用户重新提交文档')
    return this.create({ title: dto.title ?? document.name, templateId: dto.templateId ?? document.templateId, templateVersionId: dto.templateVersionId, fields: dto.fields ?? document.fields, instruction: dto.instruction ?? document.notes, materialKeys: dto.materialKeys ?? document.materials.map(item => item.objectKey), idempotency_key: dto.idempotency_key, autoStart: true }, userId, id)
  }

  /**
   * 计算当前活动批次对应的文档列补丁。
   *
   * 调用方只能以 `id = ? AND active_execution_id = ?` 写回：
   * 并发重新生成换了批次时，旧批次的结果不会覆盖新任务。
   * A run may succeed with needs_input; only a trusted validated result is a completed document.
   */
  async refresh(document: DocDocumentEntity, run?: PiRunEntity): Promise<Partial<DocDocumentEntity> | null> {
    if (!document.activeExecutionId)
      return null
    const execution = await this.executions.findOne({ where: { id: document.activeExecutionId, documentId: document.id, createdBy: document.createdBy } })
    if (!execution)
      return null
    const patch: Partial<DocDocumentEntity> = {}
    const assign = <K extends keyof DocDocumentEntity>(key: K, value: DocDocumentEntity[K]) => {
      if (!sameValue(document[key], value))
        patch[key] = value
    }
    const result = () => Object.keys(patch).length ? patch : null
    assign('stage', execution.stage)
    assign('validation', execution.validation)

    if (!execution.runId) {
      if (execution.status === 'failed') {
        assign('status', 'failed')
        assign('stage', 'failed')
        assign('errorMessage', execution.error || '工作流提交失败')
      }
      else if (execution.status === 'queued'
        && Date.now() - new Date(execution.updatedAt).getTime() > SUBMISSION_GRACE_MS) {
        const message = '工作流提交未完成，请重试'
        const updated = await this.executions.update({ id: execution.id, runId: IsNull(), status: 'queued' }, {
          status: 'failed',
          stage: 'failed',
          error: message,
        })
        if (updated.affected === 1) {
          assign('status', 'failed')
          assign('stage', 'failed')
          assign('errorMessage', message)
        }
      }
      return result()
    }

    if (!run || run.id !== execution.runId)
      run = await this.runs.findOne({ where: { id: execution.runId } })
    if (!run) {
      assign('status', 'failed')
      assign('stage', 'failed')
      assign('errorMessage', 'PI 运行记录不存在，无法确认生成结果')
      return result()
    }
    assign('runId', run.id)
    assign('result', run.result)
    if ([PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.INTERRUPTED, PiRunStatus.RECOVERING].includes(run.status)) {
      assign('status', run.status)
      return result()
    }
    if (run.status === PiRunStatus.CANCELLED) {
      assign('status', 'cancelled')
      assign('stage', 'cancelled')
      assign('errorMessage', '任务已取消')
      return result()
    }
    if (run.status !== PiRunStatus.SUCCEEDED) {
      assign('status', 'failed')
      assign('stage', 'failed')
      assign('errorMessage', run.error || '执行失败')
      return result()
    }
    if (execution.status === 'needs_input' || execution.status === 'validation_failed') {
      assign('status', execution.status)
      assign('stage', execution.status)
      assign('errorMessage', execution.validation?.missingFields?.length
        ? `缺少必要资料：${execution.validation.missingFields.join('、')}`
        : '内容或模板验收未通过')
      return result()
    }
    const reported = (run.result?.data as any)?.documentResult?.resultId
    const version = await this.versions.findOne({ where: { id: execution.templateVersionId } })
    const validation = execution.validation
    const usable = execution.status === 'done' && reported === execution.id && version && validation?.passed
      && validation.sourceHash === version.sourceHash && validation.contractHash === version.contract.contractHash
      && validation.outputHash === execution.outputHash && validation.contentHash === execution.contentHash
      && validation.engineVersion === version.engineVersion && validation.checks?.length > 0
      && validation.checks.every(check => check.passed) && execution.contentHash === documentHash(execution.content)
      && !!execution.outputObjectKey && !!execution.outputHash && execution.outputSize > 0
    const stat = usable ? await this.minio.tryStat(execution.outputObjectKey!) : null
    if (!usable || !stat || stat.size !== execution.outputSize || stat.metaData?.sha256 !== execution.outputHash) {
      assign('status', 'failed')
      assign('stage', 'failed')
      assign('errorMessage', '运行结束但没有属于本批次、通过验收且可下载的 DOCX 产物')
      return result()
    }
    assign('status', 'done')
    assign('stage', 'done')
    assign('errorMessage', '')
    assign('docxObjectKey', execution.outputObjectKey)
    assign('docxFileName', `${document.name.slice(0, 80)}.docx`)
    assign('docxSize', execution.outputSize)
    assign('outputHash', execution.outputHash)
    assign('summary', { outline: version.contract.headings, warnings: validation.warnings, validation, resultId: execution.id, engineVersion: version.engineVersion, templateVersionId: version.id })
    return result()
  }
}
