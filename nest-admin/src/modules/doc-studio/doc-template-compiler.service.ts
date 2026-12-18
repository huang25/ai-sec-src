import type { CompileDocTemplateDto } from './doc-studio.dto'
import type { DocTemplateReviewInput } from './doc-template-review'
import type { CompiledDocTemplate, DocContent, DocValidationReport } from './engine/doc-engine.types'
import { createHash, randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, Repository } from 'typeorm'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { localizeCheckMessage } from './doc-report-i18n'
import { docStudioObjectKey } from './doc-storage'
import { DocTemplateCompileExecutionEntity } from './doc-template-compile-execution.entity'
import { mergeTemplateReview } from './doc-template-review'
import { DocTemplateVersionEntity } from './doc-template-version.entity'
import { DocTemplateEntity } from './doc-template.entity'
import { compileDocx, DOC_PREVIEW_MARKER, renderDocx } from './engine/doc-engine'
import { DOC_ENGINE_VERSION, DOC_SCHEMA_VERSION } from './engine/doc-engine.types'

const MAX_SOURCE_BYTES = 30 * 1024 * 1024
const MAX_PREVIEW_BYTES = 64 * 1024 * 1024
const STATIC_SCOPE = '静态 OOXML 结构、字段写入与内容卫生检查；不等同于 Office 像素级排版验收'

interface SourceSnapshot {
  objectKey: string
  hash: string
  version: number
  compiledVersionId: string | null
}

interface CompileBinding {
  /** 模板编制批次：版本发布与该批次结果同事务落库。 */
  compileExecutionId: string
  /** 发布前再次核验 PI 运行授权（取消 / 终态 / 租约）。 */
  revalidate?: () => Promise<void>
  /** AI 审阅建议；只能修改语义属性，不能改地址。 */
  review?: DocTemplateReviewInput
  model?: string
}

/** Compiles once into immutable contracts; generation never guesses template addresses. */
@Injectable()
export class DocTemplateCompilerService {
  private readonly logger = new Logger(DocTemplateCompilerService.name)

  constructor(
    @InjectRepository(DocTemplateEntity) private readonly templates: Repository<DocTemplateEntity>,
    @InjectRepository(DocTemplateVersionEntity) private readonly templateVersions: Repository<DocTemplateVersionEntity>,
    private readonly minio: MinioService,
  ) {}

  async compile(id: number, dto: CompileDocTemplateDto, userId: number, isAdmin: boolean, binding?: CompileBinding): Promise<DocTemplateEntity> {
    let authorizedSource: SourceSnapshot | undefined
    try {
      return await this.templates.manager.transaction(async (manager) => {
        const templates = manager.getRepository(DocTemplateEntity)
        const versions = manager.getRepository(DocTemplateVersionEntity)
        // Serialise all compilers for this source, including version allocation and publication.
        const template = await templates.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })
        this.assertOwner(template, userId, isAdmin)
        // 编制开始前必须确认：当前批次仍是 running、原件未变、身份与运行绑定一致。
        const execution = binding
          ? await manager.getRepository(DocTemplateCompileExecutionEntity)
              .findOne({ where: { id: binding.compileExecutionId }, lock: { mode: 'pessimistic_write' } })
          : null
        if (binding)
          this.assertBinding(execution, template, id, userId, isAdmin)
        authorizedSource = {
          objectKey: template.objectKey,
          hash: template.hash,
          version: template.version,
          compiledVersionId: template.compiledVersionId ?? null,
        }
        const maximum = await versions.maximum('version', { templateId: id })
        const version = Number(maximum ?? 0) + 1
        if (!Number.isSafeInteger(version) || version < 1)
          throw new Error('模板版本号超出可分配范围')

        template.compileStatus = 'compiling'
        template.compiledVersionId = null
        template.compileReport = null
        await templates.save(template)

        let contract = this.emptyContract(template.hash)
        let validation: DocValidationReport
        let previewObjectKey: string | null = null
        try {
          const stat = await this.minio.tryStat(template.objectKey)
          if (!stat)
            throw new BadRequestException('模板原件不存在，请重新上传')
          if (!stat.size || stat.size > MAX_SOURCE_BYTES)
            throw new BadRequestException('模板原件为空或超过 30 MiB 上限')
          const source = await this.readBoundedSource(template.objectKey)
          const actualHash = createHash('sha256').update(source).digest('hex')
          contract = this.emptyContract(actualHash)
          if (!source.length || source.length > MAX_SOURCE_BYTES || source.length !== stat.size)
            throw new BadRequestException('模板原件大小不一致或超过 30 MiB 上限，请重新上传')
          if (!/^[a-f0-9]{64}$/i.test(template.hash || '') || actualHash !== template.hash.toLowerCase()) {
            validation = this.failureReport(contract, 'SOURCE_HASH_MISMATCH', '模板原件与上传登记的 SHA-256 不一致，请重新上传；禁止对已变更的原件进行编制')
          }
          else {
            const compiled = compileDocx(source, { overrides: dto?.overrides ?? [] })
            contract = compiled.contract
            // AI 建议只改语义属性；地址、kind 与列结构仍由 compileDocx 决定。
            if (binding?.review) {
              const reviewed = mergeTemplateReview(contract, binding.review, binding.model)
              contract = reviewed.contract
              compiled.report.contractHash = contract.contractHash
              compiled.report.warnings = [...new Set([
                ...compiled.report.warnings,
                ...reviewed.rejected.map(item => `AI 建议已忽略：${item.key || '未命名'}（${item.reason}）`),
              ])]
            }
            validation = { ...compiled.report, passed: this.reportPassed(compiled.report) }
            if (contract.sourceHash !== actualHash || !/^[a-f0-9]{64}$/i.test(contract.contractHash)
              || validation.sourceHash !== contract.sourceHash || validation.contractHash !== contract.contractHash
              || validation.engineVersion !== contract.engineVersion) {
              validation = this.failureReport(contract, 'COMPILED_CONTRACT_MISMATCH', '编制契约及校验记录未绑定当前模板原件')
            }
            if (validation.passed) {
              const trial = renderDocx(source, contract, this.trialContent(contract), { preview: true })
              validation = this.mergeReports(compiled.report, trial.report)
              if (!trial.buffer.length || trial.buffer.length > MAX_PREVIEW_BYTES) {
                validation = this.failureReport(contract, 'PREVIEW_SIZE_INVALID', '试渲染产物为空或超过 64 MiB 上限', validation)
              }
              else if (validation.passed) {
                const previewHash = createHash('sha256').update(trial.buffer).digest('hex')
                if (trial.report.outputHash !== previewHash || trial.report.contentHash !== trial.contentHash
                  || trial.report.sourceHash !== contract.sourceHash || trial.report.contractHash !== contract.contractHash
                  || trial.report.engineVersion !== contract.engineVersion) {
                  validation = this.failureReport(contract, 'PREVIEW_HASH_MISMATCH', '试渲染产物、内容与验收记录的哈希不一致', validation)
                }
                else {
                  previewObjectKey = docStudioObjectKey('previews', userId, `${randomUUID()}.docx`)
                  await this.minio.put(previewObjectKey, trial.buffer, trial.buffer.length, {
                    userMetadata: { 'uploader-id': String(userId), 'doc-template-preview': 'true', 'template-id': String(id), 'sha256': previewHash },
                    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    ifNoneMatch: '*',
                  })
                }
              }
            }
          }
        }
        catch (error) {
          const report = (error as { report?: DocValidationReport })?.report
          const message = error instanceof Error ? error.message.slice(0, 500) : '模板编制失败'
          validation = report && this.isReport(report)
            ? { ...report, passed: false, checks: [...report.checks, { code: 'COMPILATION_FAILED', passed: false, message }] }
            : this.failureReport(contract, 'COMPILATION_FAILED', message)
          previewObjectKey = null
        }

        // 发布版本前再次核验运行授权：取消、终态或租约失效一律不允许对外发布。
        await binding?.revalidate?.()

        // Every completed attempt has its own immutable record, including rejected contracts.
        const savedVersion = await versions.save(versions.create({
          id: randomUUID(),
          templateId: id,
          version,
          sourceObjectKey: template.objectKey,
          sourceHash: contract.sourceHash,
          engineVersion: contract.engineVersion,
          contract,
          validation,
          previewObjectKey: validation.passed ? previewObjectKey : null,
          createdBy: userId,
        }))
        template.version = version
        template.compileReport = validation
        template.compileStatus = validation.passed && previewObjectKey ? 'ready' : 'failed'
        template.compiledVersionId = template.compileStatus === 'ready' ? savedVersion.id : null
        template.enabled = template.compileStatus === 'ready'
        template.status = template.enabled ? 'enabled' : 'disabled'
        this.applyDerivedFields(template, contract)
        const savedTemplate = await templates.save(template)
        // 版本、模板状态与批次结果同事务提交：批次 done 时模板必然 ready。
        if (execution) {
          const ready = savedTemplate.compileStatus === 'ready' && savedTemplate.compiledVersionId === savedVersion.id
          await this.completeBatch(manager, execution, {
            status: ready ? 'done' : 'failed',
            templateVersionId: ready ? savedVersion.id : null,
            validation,
            error: ready ? '' : this.firstFailure(validation),
          })
        }
        return savedTemplate
      })
    }
    catch (error) {
      // A database failure rolls back the publishing transaction. Do not leave a stale
      // source appearing usable, but never overwrite a newer successful compilation.
      if (authorizedSource) {
        try {
          await this.persistTransactionFailure(id, authorizedSource, userId, binding?.compileExecutionId)
        }
        catch (failure) {
          this.logger.error(`模板 ${id} 编制事务及失败状态回写均失败`)
          throw new AggregateError([error, failure], '模板编制事务失败，且失败状态未能保存，请检查数据库')
        }
      }
      throw error
    }
  }

  /** Deterministic pre-analysis for AI review: read-only, no trial render, no version write. */
  async analyze(id: number, userId: number, isAdmin: boolean) {
    const template = await this.templates.findOne({ where: { id } })
    this.assertOwner(template, userId, isAdmin)
    const stat = await this.minio.tryStat(template.objectKey)
    if (!stat)
      throw new BadRequestException('模板原件不存在，请重新上传')
    if (!stat.size || stat.size > MAX_SOURCE_BYTES)
      throw new BadRequestException('模板原件为空或超过 30 MiB 上限')
    const source = await this.readBoundedSource(template.objectKey)
    const actualHash = createHash('sha256').update(source).digest('hex')
    if (!source.length || source.length !== stat.size || !/^[a-f0-9]{64}$/i.test(template.hash || '')
      || actualHash !== template.hash.toLowerCase()) {
      throw new BadRequestException('模板原件与上传登记的 SHA-256 不一致，请重新上传')
    }
    const compiled = compileDocx(source, { overrides: [] })
    return { contract: compiled.contract, report: compiled.report }
  }

  async versions(id: number): Promise<DocTemplateVersionEntity[]> {
    if (!await this.templates.findOne({ where: { id } }))
      throw new NotFoundException('模板不存在')
    return this.templateVersions.find({ where: { templateId: id }, order: { version: 'DESC' } })
  }

  private assertOwner(template: DocTemplateEntity | null, userId: number, isAdmin: boolean): asserts template is DocTemplateEntity {
    if (!template)
      throw new NotFoundException('模板不存在')
    if (!isAdmin && template.createdBy !== userId)
      throw new ForbiddenException('仅模板上传者或管理员可以编制模板')
  }

  private assertBinding(
    execution: DocTemplateCompileExecutionEntity | null,
    template: DocTemplateEntity,
    id: number,
    userId: number,
    isAdmin: boolean,
  ): asserts execution is DocTemplateCompileExecutionEntity {
    if (!execution || execution.templateId !== id || !execution.runId)
      throw new ConflictException('模板编制批次不存在或未绑定 PI 运行')
    if (execution.status !== 'running')
      throw new ConflictException('模板编制批次未处于可发布状态，禁止发布版本')
    if (execution.createdBy !== userId || execution.isAdmin !== isAdmin)
      throw new ForbiddenException('模板编制批次身份不匹配')
    if (execution.sourceObjectKey !== template.objectKey || execution.sourceHash !== template.hash)
      throw new ConflictException('模板原件在编制期间发生变化，请重新提交编制')
  }

  /** 批次结果与版本发布同事务：只有当前批次能把版本置为 done。 */
  private async completeBatch(
    manager: EntityManager,
    execution: DocTemplateCompileExecutionEntity,
    values: Pick<DocTemplateCompileExecutionEntity, 'status' | 'templateVersionId' | 'validation' | 'error'>,
  ) {
    const updated = await manager.update(DocTemplateCompileExecutionEntity, {
      id: execution.id,
      runId: execution.runId,
      status: 'running',
    }, values)
    if (updated.affected !== 1)
      throw new ConflictException('模板编制批次已失效，禁止发布模板版本')
  }

  private firstFailure(report: DocValidationReport): string {
    const failed = report.checks.find(check => !check.passed)
    return failed ? localizeCheckMessage(failed.code, failed.message).slice(0, 400) : '模板编制验收未通过'
  }

  private async readBoundedSource(objectKey: string): Promise<Buffer> {
    const stream = await this.minio.getObject(objectKey)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_SOURCE_BYTES)
        throw new BadRequestException('模板原件超过 30 MiB 上限')
      chunks.push(bytes)
    }
    return Buffer.concat(chunks, size)
  }

  private trialContent(contract: CompiledDocTemplate): DocContent {
    const fields: DocContent['fields'] = {}
    const tickGroups = new Map<string, boolean>()
    for (const field of contract.fields) {
      if (field.policy === 'manual')
        continue
      if (field.kind === 'tick') {
        const group = field.group ?? field.key
        if (!tickGroups.has(group)) {
          const selected = field.fixedValue !== false
          tickGroups.set(group, selected)
          fields[field.key] = selected ? 'true' : 'false'
        }
        else {
          fields[field.key] = 'false'
        }
        continue
      }
      if (field.kind === 'table_row') {
        const loop = field.targets.find(target => target.type === 'row_loop')
        const columns = field.columns ?? loop?.columns ?? []
        // 按编译结构里的样本行数渲染多行，预览能看出表格会展开成几行。
        const rows = Math.max(1, Math.min((loop?.endRowIndex ?? 2) - (loop?.templateRowIndex ?? 1), 20))
        fields[field.key] = Array.from({ length: rows }, () => Object.fromEntries(columns.map(column => [column.key, DOC_PREVIEW_MARKER])))
      }
      else {
        fields[field.key] = DOC_PREVIEW_MARKER
      }
    }
    return { fields }
  }

  private emptyContract(sourceHash: string): CompiledDocTemplate {
    return {
      schemaVersion: DOC_SCHEMA_VERSION,
      engineVersion: DOC_ENGINE_VERSION,
      // An unavailable source has no computed hash; never fabricate an actual-source digest.
      sourceHash: typeof sourceHash === 'string' ? sourceHash : '',
      contractHash: '',
      fields: [],
      headings: [],
      warnings: [],
    }
  }

  private isReport(report: DocValidationReport): boolean {
    return typeof report.passed === 'boolean' && Array.isArray(report.checks)
      && Array.isArray(report.missingFields) && Array.isArray(report.warnings)
  }

  private reportPassed(report: DocValidationReport): boolean {
    return this.isReport(report) && report.passed === true && report.checks.length > 0
      && report.checks.every(check => check.passed === true) && report.missingFields.length === 0
  }

  private failureReport(contract: CompiledDocTemplate, code: string, message: string, prior?: DocValidationReport): DocValidationReport {
    return {
      passed: false,
      checks: [...(prior?.checks ?? []), { code, passed: false, message }],
      missingFields: prior?.missingFields ?? [],
      warnings: prior?.warnings ?? contract.warnings,
      engineVersion: contract.engineVersion,
      sourceHash: contract.sourceHash,
      contractHash: contract.contractHash,
      ...(prior?.contentHash ? { contentHash: prior.contentHash } : {}),
      ...(prior?.outputHash ? { outputHash: prior.outputHash } : {}),
      scope: prior?.scope || STATIC_SCOPE,
    }
  }

  private mergeReports(compiled: DocValidationReport, rendered: DocValidationReport): DocValidationReport {
    return {
      ...rendered,
      passed: this.reportPassed(compiled) && this.reportPassed(rendered),
      checks: [...compiled.checks, ...rendered.checks],
      missingFields: [...new Set([...compiled.missingFields, ...rendered.missingFields])],
      warnings: [...new Set([...compiled.warnings, ...rendered.warnings])],
    }
  }

  private applyDerivedFields(template: DocTemplateEntity, contract: CompiledDocTemplate): void {
    template.placeholders = contract.fields.map(field => ({
      key: field.key,
      label: field.label,
      kind: field.kind,
      policy: field.policy,
      // 必填策略已下线：派生字段一律标记为非必填，避免历史合同把旧语义带回来。
      required: false,
      hint: field.hint,
      sample: field.sample || '',
      ...(field.columns ? { columns: field.columns } : {}),
      anchor: field.targets.find(target => target.type === 'section')?.anchor
        ?? field.targets.find(target => target.type === 'cell_para_after')?.anchor ?? null,
    }))
    template.headings = [...contract.headings]
    template.writeTypes = {}
    for (const field of contract.fields) {
      for (const target of field.targets)
        template.writeTypes[target.type] = (template.writeTypes[target.type] ?? 0) + 1
    }
    template.addrMap = {
      schemaVersion: contract.schemaVersion,
      engineVersion: contract.engineVersion,
      sourceHash: contract.sourceHash,
      contractHash: contract.contractHash,
      params: Object.fromEntries(contract.fields.map(field => [field.key, field.targets])),
    }
    template.addrParams = contract.fields.map(field => ({ ...field }))
  }

  private async persistTransactionFailure(id: number, source: SourceSnapshot, userId: number, compileExecutionId?: string): Promise<void> {
    await this.templates.manager.transaction(async (manager) => {
      const repository = manager.getRepository(DocTemplateEntity)
      const template = await repository.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })
      if (!template || template.objectKey !== source.objectKey || template.hash !== source.hash
        || template.version !== source.version || (template.compiledVersionId ?? null) !== source.compiledVersionId) {
        return
      }
      const versions = manager.getRepository(DocTemplateVersionEntity)
      const contract = this.emptyContract(source.hash)
      const validation = this.failureReport(contract, 'COMPILATION_TRANSACTION_FAILED', '模板编制事务未能提交，请检查数据库并重新编制')
      const maximum = await versions.maximum('version', { templateId: id })
      const version = Number(maximum ?? 0) + 1
      if (!Number.isSafeInteger(version) || version < 1)
        throw new Error('模板失败版本号超出可分配范围')
      await versions.save(versions.create({
        id: randomUUID(),
        templateId: id,
        version,
        sourceObjectKey: source.objectKey,
        sourceHash: contract.sourceHash,
        engineVersion: contract.engineVersion,
        contract,
        validation,
        previewObjectKey: null,
        createdBy: userId,
      }))
      template.version = version
      template.compileStatus = 'failed'
      template.compiledVersionId = null
      template.enabled = false
      template.status = 'disabled'
      template.compileReport = validation
      await repository.save(template)
      if (compileExecutionId) {
        // 事务回滚后批次仍停在 running；这里与模板失败状态一起收敛，避免永久 compiling。
        await manager.update(DocTemplateCompileExecutionEntity, { id: compileExecutionId, status: 'running' }, {
          status: 'failed',
          validation,
          error: '模板编制事务未能提交，请检查数据库并重新编制',
        })
      }
    })
  }
}
