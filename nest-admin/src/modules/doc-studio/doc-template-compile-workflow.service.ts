import type { DocMcpContext } from '../pi-workflows/doc-mcp-context'
import type { CompileDocTemplateDto } from './doc-studio.dto'
import type { DocTemplateReviewInput } from './doc-template-review'
import type { CompiledDocTemplate, DocValidationReport } from './engine/doc-engine.types'
import { randomUUID } from 'node:crypto'
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { MinioService } from '../netdisk/storage/minio.service'
import { PiRunEntity, PiRunStatus } from '../pi-workflows/pi-run.entity'
import { PiWorkflowService } from '../pi-workflows/pi-workflow.service'
import { localizeCheckMessage, localizeDocReport } from './doc-report-i18n'
import { DocTemplateCompileExecutionEntity } from './doc-template-compile-execution.entity'
import { DocTemplateCompilerService } from './doc-template-compiler.service'
import { mergeTemplateReview } from './doc-template-review'
import { DocTemplateEntity } from './doc-template.entity'

export const DOC_TEMPLATE_COMPILE_WORKFLOW_NAME = 'AI-TEMPLATE-COMPILE'
const ACTIVE_RUNS = [PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING]
/** PI 运行错误原文多为英文；列表/详情只下发中文说明，原文仍保留在运行事件与日志中。 */
const RUN_ERROR_HINTS: Array<[RegExp, string]> = [
  [/lease[- ]expired|lease_expired|execution_lease_lost|lease lost/i, '运行时心跳中断，执行租约已过期'],
  [/execution[- ]timeout|execution_timeout|timed out/i, '工作流执行超时'],
  [/worker_shutdown|worker error/i, '运行时已关闭或异常退出'],
  [/queue job ended|queue_job_ended/i, '排队任务在开始执行前结束'],
  [/recovery_reconciliation_required/i, '工具调用结果未确认，需人工核对'],
  [/authorization[- ]revoked|authorization_revoked/i, '平台授权已失效'],
  [/model[- ]policy[- ]denied|model_policy_denied/i, '模型授权未通过'],
]
export function chineseRunError(message: string | null | undefined): string | null {
  const text = (message ?? '').trim()
  if (!text)
    return null
  if (/[\u4E00-\u9FFF]/.test(text))
    return text
  for (const [pattern, hint] of RUN_ERROR_HINTS) {
    if (pattern.test(text))
      return hint
  }
  return '模板编制工作流失败，请查看运行记录了解详情'
}
/**
 * 提交后长时间没有绑定 runId，说明提交环节已经中断（进程崩溃等）。
 * 只在查询时兜底，不参与提交中的请求判断。
 */
const SUBMISSION_GRACE_MS = 5 * 60 * 1000
/** 查询接口对外暴露的批次/运行状态；与“工具是否已领取”严格区分。 */
export interface DocTemplateCompileRunView {
  compileExecutionId: string
  status: DocTemplateCompileExecutionEntity['status']
  runId: string | null
  runStatus: PiRunStatus | null
  error: string | null
  updatedAt: Date
}

/**
 * 模板编制编排。
 *
 * 状态机（批次 status 是唯一权威）：
 *   queued  —— REST 已提交、PI 运行已绑定（或正在绑定），等待 Node MCP 领取
 *   running —— 只有 compile_template 的原子领取（queued → running）才能进入
 *   done    —— 编制事务已提交：不可变版本、模板 ready 与该批次同时落库
 *   failed  —— 提交失败 / 工具异常 / 验收不通过 / 运行中止
 *
 * 查询接口只读，不得代替工具领取任务，也不得把 PI 的 running 直接写进批次状态。
 */
@Injectable()
export class DocTemplateCompileWorkflowService {
  constructor(
    @InjectRepository(DocTemplateCompileExecutionEntity) private readonly executions: Repository<DocTemplateCompileExecutionEntity>,
    @InjectRepository(DocTemplateEntity) private readonly templates: Repository<DocTemplateEntity>,
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    private readonly workflows: PiWorkflowService,
    private readonly compiler: DocTemplateCompilerService,
    private readonly minio: MinioService,
  ) {}

  async submit(templateId: number, dto: CompileDocTemplateDto, userId: number, isAdmin: boolean) {
    const overrides = dto.overrides ?? []
    const current = await this.executions.manager.transaction(async (manager) => {
      const templates = manager.getRepository(DocTemplateEntity)
      const executions = manager.getRepository(DocTemplateCompileExecutionEntity)
      const template = await templates.findOne({ where: { id: templateId }, lock: { mode: 'pessimistic_write' } })
      if (!template)
        throw new NotFoundException('模板不存在')
      if (!isAdmin && template.createdBy !== userId)
        throw new ForbiddenException('仅模板上传者或管理员可以编制模板')
      // 只有 queued/running 的批次才代表“正在编制”，compileStatus 只是展示快照。
      const active = await executions.findOne({
        where: { templateId, status: In(['queued', 'running']) },
        order: { createdAt: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      })
      if (active) {
        const sameRequest = JSON.stringify(active.overrides) === JSON.stringify(overrides)
          && active.sourceObjectKey === template.objectKey && active.sourceHash === template.hash
        if (!sameRequest)
          throw new ConflictException('当前模板已有不同策略的编制批次在执行，请等待结束或刷新后重试')
        return active
      }
      const execution = await executions.save(executions.create({
        id: randomUUID(),
        templateId,
        createdBy: userId,
        isAdmin,
        sourceObjectKey: template.objectKey,
        sourceHash: template.hash,
        overrides,
        runId: null,
        status: 'queued',
        templateVersionId: null,
        validation: null,
        error: '',
      }))
      template.compileStatus = 'compiling'
      template.compileReport = null
      template.compiledVersionId = null
      template.enabled = false
      template.status = 'disabled'
      await templates.save(template)
      return execution
    })
    if (current.runId)
      return this.submitResult(current)

    try {
      const run = await this.workflows.submit({
        workflow: DOC_TEMPLATE_COMPILE_WORKFLOW_NAME,
        task: `自动编制模板任务 ${current.id}。只调用 mcp__doc-engine__compile_template 一次，等待Node文档引擎完成字段契约、试渲染与结构验收，然后调用 report_result 汇总结果。不要执行代码、访问文件或调用其他工具。artifacts 必须为空。`,
        idempotency_key: `doc-template-compile:${current.id}`,
        resource_ids: [],
        allow_output_export: false,
      }, current.createdBy, { documentTemplateCompileExecutionId: current.id })
      const updated = await this.executions.manager.transaction(async (manager) => {
        const executions = manager.getRepository(DocTemplateCompileExecutionEntity)
        const job = await executions.findOne({ where: { id: current.id }, lock: { mode: 'pessimistic_write' } })
        if (!job)
          throw new NotFoundException('模板编制批次不存在')
        if (job.runId && job.runId !== run.id)
          throw new ConflictException('模板编制批次已绑定到其他 PI 运行')
        // PI 可能先于本事务把 runId 自行绑定（工具已领取）：此时不能再要求 queued。
        if (job.runId)
          return job
        if (job.status !== 'queued')
          throw new ConflictException('模板编制批次已结束，请重新提交')
        job.runId = run.id
        return executions.save(job)
      })
      return this.submitResult(updated)
    }
    catch (error) {
      await this.failSubmission(current.id, error)
      throw error
    }
  }

  /**
   * 查询侧状态收敛：只读 PI 运行与批次，不领取任务。
   *
   * - 批次已 done/failed：模板状态以批次为准（版本发布与批次同事务落库）。
   * - 批次 queued 且没有 runId：超过宽限期判为提交中断；否则保持等待。
   * - PI 运行仍在排队/执行：批次保持 queued，等待 compile_template 原子领取。
   * - PI 运行已结束但批次未落库：判为工具结果缺失，批次与模板一起失败。
   */
  async refreshTemplate(template: DocTemplateEntity): Promise<DocTemplateEntity> {
    const execution = await this.executions.findOne({ where: { templateId: template.id }, order: { createdAt: 'DESC' } })
    if (!execution) {
      if (template.compileStatus === 'compiling')
        return this.failTemplate(template, '没有可用的编制批次，请重新提交自动编制')
      return template
    }
    if (execution.status === 'done')
      return this.adoptCompletedBatch(template, execution)
    if (execution.status === 'failed')
      return this.reconcileFailedBatch(template, execution)

    if (!execution.runId) {
      if (Date.now() - new Date(execution.updatedAt).getTime() > SUBMISSION_GRACE_MS)
        return this.failBatch(template, execution, '工作流提交未完成，请重新提交自动编制')
      return template
    }
    const run = await this.runs.findOne({ where: { id: execution.runId } })
    if (!run)
      return this.failBatch(template, execution, 'PI 运行记录不存在，模板编制结果无法确认')
    if (ACTIVE_RUNS.includes(run.status))
      return template
    // 编制工具在运行结束前提交结果；此时批次必然已是 done/failed。仍是 queued/running 说明结果没有落库。
    const detail = run.status === PiRunStatus.SUCCEEDED
      ? '工作流结束但没有由 Node MCP 写入可验证的模板版本'
      : chineseRunError(run.error) ?? (run.status === PiRunStatus.CANCELLED ? '模板编制运行已取消' : '模板编制工作流失败')
    return this.failBatch(template, execution, detail)
  }

  /** 列表页批量读取每个模板的最新批次与运行状态（1 次批次查询 + 1 次运行查询）。 */
  async latestRunViews(templateIds: number[]): Promise<Map<number, DocTemplateCompileRunView>> {
    if (!templateIds.length)
      return new Map()
    const rows = await this.executions.createQueryBuilder('e')
      .distinctOn(['e.templateId'])
      .where('e.templateId IN (:...templateIds)', { templateIds })
      .orderBy('e.templateId', 'ASC')
      .addOrderBy('e.createdAt', 'DESC')
      .getMany()
    const runIds = [...new Set(rows.map(row => row.runId).filter((id): id is string => !!id))]
    const runs = runIds.length ? await this.runs.find({ where: { id: In(runIds) } }) : []
    const byRun = new Map(runs.map(run => [run.id, run]))
    return new Map(rows.map(row => [row.templateId, this.runView(row, row.runId ? byRun.get(row.runId) ?? null : null)]))
  }

  /** 详情页读取指定模板的最新批次与运行状态。 */
  async latestRunView(templateId: number): Promise<DocTemplateCompileRunView | null> {
    const views = await this.latestRunViews([templateId])
    return views.get(templateId) ?? null
  }

  /** Deterministic candidate contract for the current batch; read-only, no claim. */
  async analyze(context: DocMcpContext) {
    const { execution } = await this.authorize(context)
    if (execution.status === 'done' || execution.status === 'failed')
      return this.executeResult(execution)
    const analyzed = await this.compiler.analyze(execution.templateId, execution.createdBy, execution.isAdmin)
    await this.executions.update({ id: execution.id }, { analysis: { contract: analyzed.contract, report: analyzed.report } })
    return this.analysisView(analyzed.contract)
  }

  /** Persist validated AI suggestions; the final compile re-parses the immutable source. */
  async applyReview(context: DocMcpContext, input: DocTemplateReviewInput) {
    const { run, execution } = await this.authorize(context)
    if (execution.status === 'done' || execution.status === 'failed')
      return this.executeResult(execution)
    const saved = execution.analysis as { contract?: CompiledDocTemplate } | null
    let contract = saved?.contract
    if (!contract) {
      const analyzed = await this.compiler.analyze(execution.templateId, execution.createdBy, execution.isAdmin)
      contract = analyzed.contract
      await this.executions.update({ id: execution.id }, { analysis: { contract, report: analyzed.report } })
    }
    const merged = mergeTemplateReview(contract, input, run.modelRef)
    await this.executions.update({ id: execution.id }, {
      review: { input, accepted: merged.accepted, rejected: merged.rejected, model: run.modelRef },
    })
    return { accepted: merged.accepted, rejected: merged.rejected, fields: this.analysisView(merged.contract).fields, sections: merged.contract.sections ?? [] }
  }

  /** Called only by the Node MCP adapter after its short-lived context has been checked. */
  async execute(context: DocMcpContext) {
    const { run, execution } = await this.authorize(context)
    if (!execution.runId) {
      const binding = await this.executions.update({ id: execution.id, runId: IsNull() }, { runId: run.id })
      if (binding.affected !== 1) {
        const actual = await this.executions.findOne({ where: { id: execution.id } })
        if (!actual || actual.runId !== run.id)
          throw new ForbiddenException('模板编制批次已绑定到其他运行')
      }
      execution.runId = run.id
    }
    // 幂等：同一批次重复调用只返回本批次自己的结果，绝不回落到“模板当前版本”。
    if (execution.status === 'done' || execution.status === 'failed')
      return this.executeResult(execution)

    // 唯一允许进入执行态的入口：原子领取，只有一次调用能把 queued 改成 running。
    const claimed = await this.executions.update({ id: execution.id, status: 'queued' }, { status: 'running' })
    if (claimed.affected !== 1) {
      const actual = await this.executions.findOne({ where: { id: execution.id } })
      if (actual && (actual.status === 'done' || actual.status === 'failed'))
        return this.executeResult(actual)
      throw new ConflictException('此模板编制批次已在执行，禁止并发重复编制')
    }
    execution.status = 'running'

    const template = await this.templates.findOne({ where: { id: execution.templateId } })
    if (!template || (!execution.isAdmin && template.createdBy !== execution.createdBy)
      || template.compileStatus !== 'compiling' || template.objectKey !== execution.sourceObjectKey
      || template.hash !== execution.sourceHash) {
      await this.failClaimed(execution, template ?? null, '模板在编制期间发生变化，请重新提交编制')
      throw new ConflictException('模板在编制期间发生变化，请重新提交编制')
    }
    const sourceStat = await this.minio.tryStat(execution.sourceObjectKey)
    if (!sourceStat || sourceStat.metaData?.['uploader-id'] !== String(template.createdBy)) {
      await this.failClaimed(execution, template, '模板原件不存在或归属不匹配')
      throw new ForbiddenException('模板原件不存在或归属不匹配')
    }

    try {
      // 编制事务在发布版本前再次核验运行授权；版本、模板状态与本批次结果同事务提交。
      const reviewInput = this.reviewInput(execution.review)
      await this.compiler.compile(execution.templateId, { overrides: execution.overrides }, execution.createdBy, execution.isAdmin, {
        compileExecutionId: execution.id,
        revalidate: () => this.assertRunUsable(run.id),
        ...(reviewInput ? { review: reviewInput } : {}),
        model: run.modelRef,
      })
      const finished = await this.executions.findOne({ where: { id: execution.id } })
      if (!finished || finished.status === 'running') {
        const message = '模板编制结果未能保存，请重新提交编制'
        await this.failClaimed(execution, template, message)
        throw new ConflictException(message)
      }
      return this.executeResult(finished)
    }
    catch (error) {
      const latest = await this.executions.findOne({ where: { id: execution.id } })
      if (latest && latest.status === 'running')
        await this.failClaimed(execution, template, error instanceof Error ? error.message : '模板编制失败')
      throw error
    }
  }

  /** Shared run/batch authorization; never claims the batch. */
  private async authorize(context: DocMcpContext) {
    const run = await this.runs.findOne({ where: { id: context.runId } })
    if (!run || run.status !== PiRunStatus.RUNNING || run.workflowName !== DOC_TEMPLATE_COMPILE_WORKFLOW_NAME
      || run.executionId !== context.executionId || run.userId !== context.userId || run.tenantId !== context.tenantId
      || run.cancelRequestedAt || !run.leaseExpiresAt || run.leaseExpiresAt.getTime() <= Date.now()) {
      throw new ForbiddenException('模板编制运行授权已失效')
    }
    const executionId = run.authorizationSnapshot?.documentTemplateCompileExecutionId
    if (typeof executionId !== 'string')
      throw new ForbiddenException('当前运行未授权模板编制批次')
    const execution = await this.executions.findOne({ where: { id: executionId, createdBy: run.userId } })
    if (!execution || (execution.runId && execution.runId !== run.id))
      throw new ForbiddenException('模板编制批次与运行不匹配')
    return { run, execution }
  }

  private reviewInput(review: Record<string, unknown> | null): DocTemplateReviewInput | undefined {
    const input = review && typeof review === 'object' ? review.input : undefined
    return input && typeof input === 'object' ? input as DocTemplateReviewInput : undefined
  }

  private analysisView(contract: CompiledDocTemplate) {
    return {
      sourceHash: contract.sourceHash,
      headings: contract.headings,
      warnings: contract.warnings,
      fields: contract.fields.map(field => ({
        key: field.key,
        label: field.label,
        kind: field.kind,
        policy: field.policy,
        hint: field.hint,
        sample: field.sample ?? '',
        ...(field.columns ? { columns: field.columns } : {}),
        ...(field.options ? { options: field.options } : {}),
        ...(field.group ? { group: field.group } : {}),
        targetTypes: [...new Set(field.targets.map(target => target.type))],
      })),
    }
  }

  private async submitResult(execution: DocTemplateCompileExecutionEntity) {
    const run = execution.runId ? await this.runs.findOne({ where: { id: execution.runId } }) : null
    // 状态只由本批次推导：不得用“模板当前版本”冒充本批次结果。
    const compileStatus = execution.status === 'done'
      ? (execution.validation?.passed === true && execution.templateVersionId ? 'ready' : 'failed')
      : execution.status === 'failed' ? 'failed' : 'compiling'
    return {
      id: execution.templateId,
      runId: execution.runId,
      compileExecutionId: execution.id,
      status: compileStatus,
      compileStatus,
      compileStage: execution.status,
      runStatus: run?.status ?? null,
      compiledVersionId: execution.templateVersionId ?? null,
      compileReport: localizeDocReport(execution.validation),
      error: this.reportError(execution),
    }
  }

  /** 批次错误优先按验收记录里的校验码转中文；历史英文原文也走同一条映射。 */
  private reportError(execution: DocTemplateCompileExecutionEntity): string | null {
    const raw = execution.error || null
    if (raw && /[\u4E00-\u9FFF]/.test(raw))
      return raw
    const failed = execution.validation?.checks.find(check => !check.passed)
    if (failed)
      return localizeCheckMessage(failed.code, failed.message)
    return chineseRunError(raw)
  }

  private runView(execution: DocTemplateCompileExecutionEntity, run: PiRunEntity | null): DocTemplateCompileRunView {
    return {
      compileExecutionId: execution.id,
      status: execution.status,
      runId: execution.runId,
      runStatus: run?.status ?? null,
      error: this.reportError(execution),
      updatedAt: execution.updatedAt,
    }
  }

  private executeResult(execution: DocTemplateCompileExecutionEntity) {
    const passed = execution.status === 'done' && execution.validation?.passed === true && !!execution.templateVersionId
    return {
      status: passed ? 'ready' : 'failed',
      templateId: execution.templateId,
      templateVersionId: execution.templateVersionId,
      compileExecutionId: execution.id,
      runId: execution.runId,
      compileReport: execution.validation,
      error: execution.error || null,
    }
  }

  /** 批次已完成但模板快照尚未对齐（历史数据/人工改库）时按批次结果收敛，不读取其他版本。 */
  private async adoptCompletedBatch(template: DocTemplateEntity, execution: DocTemplateCompileExecutionEntity) {
    if (!execution.templateVersionId || template.compileStatus !== 'compiling')
      return template
    const passed = execution.validation?.passed === true
    const report = execution.validation ?? this.failureReport(execution.sourceHash, '模板编制结果缺少验收记录')
    await this.templates.update({ id: template.id, compileStatus: 'compiling' }, {
      compileStatus: passed ? 'ready' : 'failed',
      compiledVersionId: passed ? execution.templateVersionId : null,
      compileReport: report,
      enabled: passed,
      status: passed ? 'enabled' : 'disabled',
    })
    return await this.templates.findOne({ where: { id: template.id } }) ?? template
  }

  private async reconcileFailedBatch(template: DocTemplateEntity, execution: DocTemplateCompileExecutionEntity) {
    if (template.compileStatus !== 'compiling' || !this.sameSource(template, execution))
      return template
    return this.failTemplate(template, chineseRunError(execution.error) ?? '模板编制未完成', execution.validation ?? undefined)
  }

  private sameSource(template: DocTemplateEntity, execution: DocTemplateCompileExecutionEntity) {
    return template.objectKey === execution.sourceObjectKey && template.hash === execution.sourceHash
  }

  /** 运行期间再次核验：取消、终态、租约失效都不允许发布模板版本。 */
  private async assertRunUsable(runId: string) {
    const run = await this.runs.findOne({ where: { id: runId } })
    if (!run || run.status !== PiRunStatus.RUNNING || run.cancelRequestedAt
      || !run.leaseExpiresAt || run.leaseExpiresAt.getTime() <= Date.now()) {
      throw new ConflictException('模板编制运行授权已失效，禁止发布模板版本')
    }
  }

  /** 工具侧失败：批次与模板同时收敛，避免长期停留在 compiling。 */
  private async failClaimed(execution: DocTemplateCompileExecutionEntity, template: DocTemplateEntity | null, message: string) {
    const report = this.failureReport(execution.sourceHash, message.slice(0, 400))
    await this.executions.update({ id: execution.id, status: In(['running', 'queued']) }, {
      status: 'failed',
      validation: report,
      error: message.slice(0, 400),
    })
    if (template)
      await this.failTemplate(template, message, report)
  }

  private async failBatch(template: DocTemplateEntity, execution: DocTemplateCompileExecutionEntity, message: string) {
    const report = this.failureReport(execution.sourceHash, message.slice(0, 400))
    const updated = await this.executions.update({ id: execution.id, status: In(['queued', 'running']) }, {
      status: 'failed',
      validation: report,
      error: message.slice(0, 400),
    })
    if (!updated.affected)
      return template
    return this.failTemplate(template, message, report)
  }

  private async failTemplate(template: DocTemplateEntity, message: string, report?: DocValidationReport) {
    const validation = report ?? this.failureReport(template.hash, message.slice(0, 400))
    const updated = await this.templates.update({ id: template.id, compileStatus: 'compiling' }, {
      compileStatus: 'failed',
      compiledVersionId: null,
      compileReport: validation,
      enabled: false,
      status: 'disabled',
    })
    if (!updated.affected)
      return template
    return await this.templates.findOne({ where: { id: template.id } }) ?? template
  }

  private failureReport(sourceHash: string, message: string): DocValidationReport {
    return {
      passed: false,
      checks: [{ code: 'WORKFLOW_SUBMISSION_FAILED', passed: false, message }],
      missingFields: [],
      warnings: [],
      engineVersion: '',
      sourceHash,
      contractHash: '',
      scope: '模板工作流未启动，尚未执行 DOCX 编制或试渲染。',
    }
  }

  private async failSubmission(id: string, error: unknown) {
    const execution = await this.executions.findOne({ where: { id } })
    if (!execution || execution.runId)
      return
    const message = error instanceof Error ? error.message.slice(0, 400) : '模板工作流启动失败'
    const report = this.failureReport(execution.sourceHash, message)
    await this.executions.update({ id, runId: IsNull() }, { status: 'failed', validation: report, error: message })
    await this.templates.update({ id: execution.templateId, compileStatus: 'compiling', hash: execution.sourceHash }, {
      compileStatus: 'failed',
      compiledVersionId: null,
      enabled: false,
      status: 'disabled',
      compileReport: report,
    })
  }
}
