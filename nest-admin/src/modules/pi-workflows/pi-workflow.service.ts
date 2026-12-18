import type { EntityManager } from 'typeorm'
import type { PiScope } from './pi-scope.service'

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { InjectQueue } from '@nestjs/bull'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'

import { Queue } from 'bull'
import { DataSource, IsNull, LessThan, Repository } from 'typeorm'
import { env } from '~/global/env'
import { GwKeyService } from '~/modules/gateway/key/key.service'
import { FilePermissionService } from '~/modules/netdisk/permission/file-permission.service'
import { PiExtSystemService } from '~/modules/pi-catalog/pi-ext-system.service'
import { PiMcpService } from '~/modules/pi-catalog/pi-mcp.service'
import { PiSkillService } from '~/modules/pi-catalog/pi-skill.service'

import { MenuService } from '~/modules/system/menu/menu.service'
import { openPiArtifact, openPiTask, redactPiAudit, sealPiArtifact, sealPiTask } from './pi-audit-security'
import { PiModelPolicyService } from './pi-model-policy.service'
import { PiResourceGrant, PiResourceService } from './pi-resource.service'
import { assertPiSubmissionAllowed, assertPiWorkflowAllowed } from './pi-rollout'
import { PiRunEventEntity } from './pi-run-event.entity'
import { PiRunEntity, PiRunStatus } from './pi-run.entity'
import { PiScopeService } from './pi-scope.service'
import { piToolName } from './pi-tool-name'
import { CreatePiWorkflowDto, RuntimeEventDto, SubmitPiRunDto } from './pi-workflow.dto'
import { PiWorkflowEntity } from './pi-workflow.entity'

export const PI_RUN_QUEUE = 'pi:workflow-runs'
/**
 * 单段模型轮次上限。批量处理多份资料的工作流（如一次导入十几份 PDF）一份就要十几轮，50 轮会频繁挂起等人工「继续」，
 *  因此放到 200；再大的批次靠「继续」增量。真正的兜底仍是时长上限与工具次数上限。
 */
const MODEL_GENERATIONS_PER_SEGMENT = 200
const TOOL_CALLS_PER_SEGMENT = 200

/** 工作流定义字段的界面中文名，用于把校验错误指向具体字段 */
const DEFINITION_KEY_LABELS: Record<string, string> = {
  description: '说明',
  systemPrompt: '系统提示词',
  tools: '内置工具',
  skills: '技能',
  mcpServers: 'MCP 服务',
  externalSystems: '外部系统',
}

export interface PiRunJob {
  runId: string
  userId: number
  tenantId: string | null
  workflowName: string
  workflowVersion: number
  task: string
  model: string
  definition: Record<string, unknown>
  authorization: Record<string, unknown>
  recovery?: { version: number, attempt: number, runtimeStateRef: string, budget: Record<string, unknown> | null }
  maintenance?: { action: 'inspect' | 'purge' | 'delivery', requestId: string, paths?: string[] }
  signature: string
}

@Injectable()
export class PiWorkflowService {
  private readonly logger = new Logger(PiWorkflowService.name)
  private recovering = false
  constructor(
    private readonly dataSource: DataSource,
        @InjectRepository(PiWorkflowEntity) private readonly workflowRepository: Repository<PiWorkflowEntity>,
        @InjectRepository(PiRunEntity) private readonly runRepository: Repository<PiRunEntity>,
        @InjectRepository(PiRunEventEntity) private readonly eventRepository: Repository<PiRunEventEntity>,
        @InjectQueue(PI_RUN_QUEUE) private readonly queue: Queue<PiRunJob>,
        private readonly resources: PiResourceService,
        private readonly models: PiModelPolicyService,
        private readonly scopes: PiScopeService,
        private readonly keys: GwKeyService,
        private readonly skills: PiSkillService,
        private readonly mcp: PiMcpService,
        private readonly ext: PiExtSystemService,
        private readonly filePermissions: FilePermissionService,
        private readonly menus: MenuService,
  ) {}

  async publishWorkflow(dto: CreatePiWorkflowDto, userId: number) {
    const scope = await this.scopes.resolve(userId)
    const definition = await this.validateWorkflowDefinition(dto.name, dto.definition, scope)
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pi-workflow:${scope.tenantId}:${dto.name}`])
      const latest = await manager.findOne(PiWorkflowEntity, {
        where: { name: dto.name, tenantId: scope.tenantId },
        order: { version: 'DESC' },
      })
      return manager.save(manager.create(PiWorkflowEntity, {
        name: dto.name,
        tenantId: scope.tenantId,
        description: dto.description,
        definition,
        version: (latest?.version ?? 0) + 1,
        createdBy: userId,
      }))
    })
  }

  async workflows(userId: number, page?: number, pageSize?: number, keyword?: string) {
    const search = keyword?.trim() ?? ''
    // 平台工作流定义全局共享：所有租户可见全部定义（发布仍归属发布者租户）。
    const createBase = () => {
      const builder = this.workflowRepository.createQueryBuilder('workflow')
      if (search !== '')
        builder.andWhere('(workflow.name ILIKE :keyword OR workflow.description ILIKE :keyword)', { keyword: `%${search}%` })
      return builder
    }
    // 无分页参数时保持原行为：调用方只需要全部工作流名称。
    if (page === undefined) {
      return createBase()
        .distinctOn(['workflow.name'])
        .orderBy('workflow.name', 'ASC')
        .addOrderBy('workflow.version', 'DESC')
        .getMany()
    }
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000
      || pageSize === undefined || !Number.isSafeInteger(pageSize) || pageSize < 1) {
      throw new BadRequestException('分页参数不合法')
    }
    const size = Math.min(pageSize, 100)
    // distinctOn 不能直接配 getManyAndCount：count 必须单独按 name 去重统计。
    const counter = createBase().select('COUNT(DISTINCT workflow.name)', 'count')
    const [items, total] = await Promise.all([
      createBase()
        .distinctOn(['workflow.name'])
        .orderBy('workflow.name', 'ASC')
        .addOrderBy('workflow.version', 'DESC')
        .limit(size)
        .offset((page - 1) * size)
        .getMany(),
      counter.getRawOne<{ count: string }>(),
    ])
    return { items, totalItems: Number(total?.count ?? 0), page, pageSize: size }
  }

  /**
   * 提交一次工作流运行。
   *
   * options.resourceOwnerId 为资源归属者（上传者）用户 ID，缺省表示资源归属提交人本人。
   * 仅服务端内部调用可传（如课程评测管理员代启动他人上传的任务），HTTP 入口不会透传该值。
   */
  async submit(dto: SubmitPiRunDto, userId: number, options?: { resourceOwnerId?: number, teachingTaskId?: number, sourceRunId?: string, documentExecutionId?: string, documentTemplateCompileExecutionId?: string }) {
    assertPiWorkflowAllowed(dto.workflow)
    assertPiSubmissionAllowed()
    this.assertRuntimeConfigured()
    const scope = await this.scopes.resolve(userId)
    const { run, definition } = await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pi-submit:${scope.tenantId}:${userId}:${dto.idempotency_key}`])
      const workflows = manager.getRepository(PiWorkflowEntity)
      const runs = manager.getRepository(PiRunEntity)
      // 平台工作流定义全局共享：按 name 取最高版本，不再按提交者租户过滤，
      // 使任意租户（上传者/管理员）提交的运行都能引用平台级已发布定义。
      const workflow = await workflows.findOne({ where: { name: dto.workflow }, order: { version: 'DESC' } })
      if (!workflow)
        throw new NotFoundException('工作流不存在')

      const prior = await runs.findOne({ where: { userId, tenantId: scope.tenantId, idempotencyKey: dto.idempotency_key } })
      if (prior) {
        const retryHash = createHash('sha256').update(JSON.stringify({
          workflow: prior.workflowName,
          version: prior.workflowVersion,
          task: dto.task,
          ...(dto.allow_output_export === true ? { allowOutputExport: true } : {}),
          tenantId: prior.tenantId,
          model: prior.modelRef,
          resourceIds: [...new Set(dto.resource_ids ?? [])].sort(),
        })).digest('hex')
        if (prior.workflowName !== dto.workflow || prior.requestHash !== retryHash)
          throw new ConflictException('同一个幂等键已用于不同内容的提交，请重新提交')
        const pinnedWorkflow = await workflows.findOne({
          where: { name: prior.workflowName, version: prior.workflowVersion },
        })
        if (!pinnedWorkflow)
          throw new ServiceUnavailableException('当前任务固定的工作流版本已不可用')
        return { run: prior, definition: pinnedWorkflow.definition }
      }

      const modelRef = typeof workflow.definition.model === 'string' ? workflow.definition.model : 'ollama/qwen3.6:35b'
      await this.models.authorize(modelRef, userId)
      // 资源归属者默认是提交人；评测场景下管理员代启动他人课程时由调用方显式声明上传者。
      // 跨归属者提交必须匹配已授权的原运行，或已登记的课程及其操作权限。
      const resourceOwnerId = options?.resourceOwnerId ?? userId
      if (resourceOwnerId !== userId) {
        if (options?.sourceRunId) {
          const original = await this.getRun(options.sourceRunId, userId)
          const resources = (original.authorizationSnapshot.resources ?? []) as PiResourceGrant[]
          if (original.workflowName !== dto.workflow
            || !isDeepStrictEqual(resources.map(resource => resource.id).sort(), [...(dto.resource_ids ?? [])].sort())
            || resources.some(resource => (resource.ownerId ?? original.userId) !== resourceOwnerId)) {
            throw new ForbiddenException('重新运行的输入资源与原任务不一致')
          }
        }
        else {
          await this.authorizeProxySubmission(userId, options?.teachingTaskId && dto.workflow === 'AI-COURSE'
            ? { taskId: options.teachingTaskId, ownerId: resourceOwnerId, resourceIds: dto.resource_ids ?? [] }
            : undefined)
        }
      }
      const grants: PiResourceGrant[] = await this.resources.authorize(dto.resource_ids ?? [], userId, resourceOwnerId)
      const requestHash = createHash('sha256').update(JSON.stringify({
        workflow: workflow.name,
        version: workflow.version,
        task: dto.task,
        ...(dto.allow_output_export === true ? { allowOutputExport: true } : {}),
        tenantId: scope.tenantId,
        model: typeof workflow.definition.model === 'string' ? workflow.definition.model : 'ollama/qwen3.6:35b',
        resourceIds: grants.map(grant => grant.id).sort(),
      })).digest('hex')

      const runId = randomUUID()
      // 提交时刻解析一次能力：引用的技能/工具/动作若已失效，在入队前就暴露
      const capability = await this.resolveCapabilities(workflow.definition, scope)
      const authorization = {
        runId,
        userId,
        tenantId: scope.tenantId,
        workflowName: workflow.name,
        workflowVersion: workflow.version,
        capabilities: capability.toolCodes,
        // Trusted business binding: not exposed on the public submission DTO or model arguments.
        ...(options?.documentExecutionId ? { documentExecutionId: options.documentExecutionId } : {}),
        ...(options?.documentTemplateCompileExecutionId ? { documentTemplateCompileExecutionId: options.documentTemplateCompileExecutionId } : {}),
        resources: grants,
        allowOutputExport: dto.allow_output_export === true && workflow.definition.allowOutputExport === true,
        issuedAt: new Date().toISOString(),
      }
      const run = runs.create({
        id: runId,
        userId,
        tenantId: scope.tenantId,
        workflowName: workflow.name,
        workflowVersion: workflow.version,
        task: sealPiTask(dto.task, this.assertRuntimeConfigured()),
        requestHash,
        idempotencyKey: dto.idempotency_key,
        status: PiRunStatus.QUEUED,
        modelRef: typeof workflow.definition.model === 'string' ? workflow.definition.model : 'ollama/qwen3.6:35b',
        result: null,
        error: null,
        authorizationSnapshot: authorization,
        configSnapshot: capability.snapshot,
        dispatchedAt: null,
        cancelRequestedAt: null,
        executionId: null,
        leaseExpiresAt: null,
        runtimeStateRef: env('PI_RUNTIME_RECOVERY_ENABLED', 'false') === 'true' ? runId : null,
        resumeCount: 0,
        executionBudget: env('PI_RUNTIME_RECOVERY_ENABLED', 'false') === 'true'
          ? {
              version: 1,
              maxDurationMs: Number((workflow.definition.sandbox as { timeoutSec: number }).timeoutSec) * 1000,
              elapsedMs: 0,
              toolCalls: 0,
              modelGenerations: 0,
              maxToolCalls: TOOL_CALLS_PER_SEGMENT,
              maxModelGenerations: MODEL_GENERATIONS_PER_SEGMENT,
            }
          : null,
        recoveryStorage: null,
        interruptedAt: null,
        interruptionCode: null,
      })
      await manager.save(run)
      const event = manager.create(PiRunEventEntity, {
        runId,
        eventKey: `platform:queued:${runId}`,
        type: 'queued',
        payload: { status: PiRunStatus.QUEUED, userId, tenantId: run.tenantId },
      })
      await manager.save(event)
      await manager.insert(PiRunEventEntity, {
        runId,
        eventKey: `platform:authorized:${runId}`,
        type: 'authorization',
        payload: { decision: 'allow', phase: 'submission', userId, tenantId: scope.tenantId, workflowVersion: workflow.version, resourceIds: grants.map(grant => grant.id), model: modelRef },
      })
      return { run, definition: workflow.definition }
    })
    try {
      if (run.status === PiRunStatus.QUEUED && !run.dispatchedAt)
        await this.enqueue(run, definition)
    }
    catch (error) {
      this.logger.warn(`Task ${run.id} is persisted; queue dispatch will be retried`)
      await this.recordControlError(run.id, `platform:enqueue-failed:${run.id}`, {
        code: 'QUEUE_DISPATCH_FAILED',
        category: 'platform',
        message: error instanceof Error ? error.message : String(error),
        phase: 'queue',
        ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
      })
    }
    return this.publicRun(run)
  }

  @Interval(3600000)
  async cleanupExpiredRuns() {
    const days = Number(env('PI_RUNTIME_RETENTION_DAYS', '30'))
    if (!Number.isSafeInteger(days) || days < 1 || days > 3650) {
      this.logger.error('PI_RUNTIME_RETENTION_DAYS must be between 1 and 3650; cleanup skipped')
      return
    }
    const expired = await this.runRepository.createQueryBuilder('run')
      .where('status IN (:...statuses) AND updated_at < :cutoff', {
        statuses: [PiRunStatus.SUCCEEDED, PiRunStatus.FAILED, PiRunStatus.CANCELLED],
        cutoff: new Date(Date.now() - days * 86400000),
      })
      .andWhere('runtime_state_ref IS NULL')
      .take(1000)
      .getMany()
    let deleted = 0
    for (const run of expired) {
      try {
        const job = await this.queue.getJob(run.id)
        if (job) {
          if (await job.getState() === 'active')
            continue
          await job.remove()
        }
        const result = await this.runRepository.delete({ id: run.id, status: run.status })
        deleted += result.affected ?? 0
      }
      catch {
        this.logger.warn(`pi-runtime retention deferred: run=${run.id}`)
      }
    }
    this.logger.log(`pi-runtime retention cleanup: deleted=${deleted}, retentionDays=${days}`)
  }

  @Interval(5000)
  async recoverUndispatchedRuns() {
    if (this.recovering || !env('PI_RUNTIME_TASK_SECRET', ''))
      return
    this.recovering = true
    try {
      const expired = await this.runRepository.find({
        where: { status: PiRunStatus.RUNNING, leaseExpiresAt: LessThan(new Date()) },
        take: 100,
      })
      for (const run of expired) {
        await this.dataSource.transaction(async (manager) => {
          const current = await manager.findOne(PiRunEntity, { where: { id: run.id }, lock: { mode: 'pessimistic_write' } })
          if (current?.status === PiRunStatus.RUNNING && current.leaseExpiresAt && current.leaseExpiresAt <= new Date()) {
            await this.recordControlError(current.id, `platform:lease-expired:${current.id}`, {
              code: 'LEASE_EXPIRED',
              category: 'platform',
              message: 'runtime execution lease expired',
              phase: 'lease',
            }, manager)
            if (current.runtimeStateRef && !current.cancelRequestedAt) {
              await manager.update(PiRunEntity, { id: current.id }, {
                status: PiRunStatus.INTERRUPTED,
                interruptedAt: new Date(),
                interruptionCode: 'LEASE_EXPIRED',
                leaseExpiresAt: null,
              })
              await manager.insert(PiRunEventEntity, { runId: current.id, eventKey: `interrupted:lease:${current.executionId}`, type: 'interrupted', payload: { code: 'LEASE_EXPIRED', message: '执行进程已失联，可核对后继续任务', resumeCount: current.resumeCount } })
            }
            else {
              await this.setTerminal(current, current.cancelRequestedAt ? PiRunStatus.CANCELLED : PiRunStatus.FAILED, null, 'runtime execution lease expired', manager)
            }
          }
        })
      }
      const queued = await this.runRepository.find({
        where: [
          { status: PiRunStatus.QUEUED, dispatchedAt: IsNull() },
          { status: PiRunStatus.QUEUED, dispatchedAt: LessThan(new Date(Date.now() - 60000)) },
          { status: PiRunStatus.RECOVERING, dispatchedAt: IsNull() },
          { status: PiRunStatus.RECOVERING, dispatchedAt: LessThan(new Date(Date.now() - 60000)) },
        ],
        order: { createdAt: 'ASC' },
        take: 100,
      })
      for (const run of queued) {
        try {
          const existing = await this.queue.getJob(run.resumeCount ? `${run.id}:resume:${run.resumeCount}` : run.id)
          if (existing) {
            const state = await existing.getState()
            if (state === 'failed' || state === 'completed') {
              await this.recordControlError(run.id, `platform:queue-job-ended:${run.id}`, {
                code: 'QUEUE_JOB_ENDED',
                category: 'platform',
                message: 'queue job ended before execution was claimed',
                phase: 'queue',
              })
              if (!await this.suspendDispatch(run.id, 'QUEUE_JOB_ENDED', '派发中断，可重试继续'))
                await this.setTerminal(run, PiRunStatus.FAILED, null, 'queue job ended before execution was claimed')
            }
            else {
              await this.runRepository.update({ id: run.id }, { dispatchedAt: new Date() })
            }
            continue
          }
          const workflow = await this.workflowRepository.findOne({
            where: { name: run.workflowName, version: run.workflowVersion },
          })
          if (!workflow) {
            await this.recordControlError(run.id, `platform:workflow-unavailable:${run.id}`, {
              code: 'WORKFLOW_UNAVAILABLE',
              category: 'platform',
              message: '当前任务固定的工作流版本已不可用',
              phase: 'prepare',
            })
            if (!await this.suspendDispatch(run.id, 'RECOVERY_INCOMPATIBLE', '原工作流版本暂不可用'))
              await this.setTerminal(run, PiRunStatus.FAILED, null, '当前任务固定的工作流版本已不可用')
            continue
          }
          await this.enqueue(run, workflow.definition)
        }
        catch (error) {
          this.logger.warn(`pi-runtime recovery failed: run=${run.id}, reason=${error instanceof Error ? error.message : String(error)}`)
          return
        }
      }
    }
    finally {
      this.recovering = false
    }
  }

  private async suspendDispatch(runId: string, code: string, message: string, manager?: EntityManager): Promise<boolean> {
    if (!manager)
      return this.dataSource.transaction(tx => this.suspendDispatch(runId, code, message, tx))
    const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
    if (!run?.runtimeStateRef || run.status !== PiRunStatus.RECOVERING)
      return false
    await manager.update(PiRunEntity, { id: runId }, { status: PiRunStatus.INTERRUPTED, interruptedAt: new Date(), interruptionCode: code, error: message, leaseExpiresAt: null })
    await manager.insert(PiRunEventEntity, { runId, eventKey: `dispatch-interrupted:${run.resumeCount}:${code}`, type: 'interrupted', payload: { code, message } })
    return true
  }

  /**
   * 把定义里的三类引用解析成一次运行实际可用的能力：
   * 内置工具名、动态工具名（mcp__/ext__）、技能快照、配置哈希。
   * includeSecrets=false 用于发布与提交校验；只有代理执行时才取凭据。
   */
  private async resolveCapabilities(
    definition: Record<string, unknown>,
    scope: PiScope,
  ) {
    const tools = Array.isArray(definition.tools)
      ? (definition.tools as unknown[]).filter((tool): tool is string => typeof tool === 'string')
      : []
    const skillCodes = Array.isArray(definition.skills)
      ? (definition.skills as unknown[]).filter((code): code is string => typeof code === 'string')
      : []
    const mcpRefs = this.mcpRefs(definition.mcpServers)
    const extRefs = this.extRefs(definition.externalSystems)

    const skillSnapshots = await this.skills.resolve(scope.tenantId, skillCodes)
    const mcpPlans = mcpRefs.length > 0
      ? await this.mcp.resolveForPlan(scope.tenantId, mcpRefs.map(ref => ref.server))
      : []
    const extPlans = extRefs.length > 0
      ? await this.ext.resolveForPlan(scope.tenantId, extRefs)
      : []

    // MCP 的工具名要到运行时 tools/list 才知道，快照里只记服务；
    // HTTP 外部系统的动作在 config 里，可以精确记录；MCP 整选同样只能记系统。
    const toolCodes = [
      ...tools,
      ...extPlans.flatMap(plan => plan.actions.map(action => piToolName('ext', plan.code, action.code))),
    ]

    return {
      toolCodes,
      skillSnapshots,
      mcpPlans,
      extPlans,
      snapshot: {
        skills: skillSnapshots.map(skill => ({ code: skill.code, contentHash: skill.contentHash })),
        systems: [
          ...mcpPlans.map(plan => ({ kind: 'mcp', code: plan.code, configHash: plan.configHash })),
          ...extPlans.map(plan => ({
            kind: 'external',
            code: plan.code,
            configHash: plan.configHash,
            ...(plan.dynamic ? { dynamic: true } : {}),
            ...(plan.callMode === 'mcp' ? { mcpTransport: plan.mcpTransport } : {}),
          })),
        ],
        capabilities: toolCodes,
      },
    }
  }

  /**
   * 校验并规范化工作流定义。
   *
   * 三类能力全部按「引用」校验，定义里不保存地址、凭据、工具实现：
   * - tools          内置工具白名单（report_result 是运行管道，不可选）
   * - skills         技能 code 列表
   * - mcpServers     [{ server }]，工具白名单由 MCP 服务自身决定
   * - externalSystems [{ system, actions }] 或 [{ system, all }]；HTTP 整选在发布时展开，
   *                   MCP 整选由运行期 tools/list 发现
   */
  private async validateWorkflowDefinition(name: string, input: Record<string, unknown>, scope: PiScope) {
    const fieldLabel = (key: string) => DEFINITION_KEY_LABELS[key] ?? key
    const stringField = (key: string, maxLength: number) => {
      const value = input[key]
      if (typeof value !== 'string' || value.length === 0 || value.length > maxLength)
        throw new ConflictException(`工作流${fieldLabel(key)}需为 1–${maxLength} 个字符`)
      return value
    }
    const stringList = (key: string, allowed: readonly string[]) => {
      const value = input[key]
      if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !allowed.includes(item)))
        throw new ConflictException(`工作流${fieldLabel(key)}只能是：${allowed.join('、')}`)
      return value as string[]
    }
    const sandbox = input.sandbox as Record<string, unknown> | undefined
    if (!sandbox || sandbox.image !== 'pi-runtime-sandbox:latest')
      throw new ConflictException('沙箱镜像不合法')
    if (!Number.isInteger(sandbox.memoryMb) || Number(sandbox.memoryMb) < 128 || Number(sandbox.memoryMb) > 4096)
      throw new ConflictException('内存需为 128–4096 MB 之间的整数')
    if (typeof sandbox.cpus !== 'number' || sandbox.cpus < 0.1 || sandbox.cpus > 4)
      throw new ConflictException('CPU 需为 0.1–4 之间的数字')
    if (!Number.isInteger(sandbox.timeoutSec) || Number(sandbox.timeoutSec) < 10 || Number(sandbox.timeoutSec) > 3600)
      throw new ConflictException('超时需为 10–3600 秒之间的整数')
    // 容器内可访问路径由平台固定，工作流无权配置或扩大：
    // /workspace 是只读工作区，/workspace/out 是唯一的可写产物目录（导出开关另控）。
    const allowedPaths = ['/workspace', '/workspace/out']
    if (input.mounts !== undefined && (!Array.isArray(input.mounts) || input.mounts.length > 0))
      throw new ConflictException('工作流不允许挂载宿主目录')
    if (input.resources !== undefined && (!Array.isArray(input.resources) || input.resources.length > 0))
      throw new ConflictException('输入文件需在提交任务时逐个授权，不能写入工作流定义')
    if (input.model !== undefined && (typeof input.model !== 'string' || !/^(?:ollama|newapi)\/.{1,150}$/.test(input.model)))
      throw new ConflictException('模型引用必须使用 ollama/ 或 newapi/ 前缀')
    if (input.allowOutputExport !== undefined && typeof input.allowOutputExport !== 'boolean')
      throw new ConflictException('输出导出开关必须是布尔值')

    // 内置工具：report_result 是运行管道，不允许出现在可选能力里
    const tools = stringList('tools', ['read', 'write', 'edit', 'bash'])
    if (tools.length > 8)
      throw new ConflictException('内置工具最多选择 8 个')

    const skills = this.codeList(input.skills, 'skills', 20)
    await this.skills.resolve(scope.tenantId, skills)

    const mcpServers = this.mcpRefs(input.mcpServers)
    if (mcpServers.length > 10)
      throw new ConflictException('MCP 服务最多引用 10 个')
    // 工具授权属于 MCP 服务自身的 allowedTools，工作流只引用服务，
    // 因此这里只校验服务存在且启用，不逐个校验工具名。
    if (mcpServers.length > 0)
      await this.mcp.resolveForPlan(scope.tenantId, mcpServers.map(ref => ref.server))

    const externalSystems = this.extRefs(input.externalSystems)
    if (externalSystems.length > 10)
      throw new ConflictException('外部系统最多引用 10 个')
    const seenSystems = new Set<string>()
    for (const ref of externalSystems) {
      if (seenSystems.has(ref.system))
        throw new ConflictException(`外部系统 ${ref.system} 被重复引用`)
      seenSystems.add(ref.system)
    }

    let normalizedExternalSystems: { system: string, actions: string[], all?: boolean, writeConfirm: boolean }[] = externalSystems.map(ref => ({
      system: ref.system,
      actions: ref.actions,
      writeConfirm: ref.writeConfirm,
    }))
    if (externalSystems.length > 0) {
      const plans = await this.ext.resolveForPlan(scope.tenantId, externalSystems)
      const byCode = new Map(plans.map(plan => [plan.code, plan]))
      normalizedExternalSystems = externalSystems.map((ref) => {
        const plan = byCode.get(ref.system)
        if (!plan)
          throw new ConflictException(`外部系统不可用：${ref.system}`)
        // MCP 整选不落动作，运行期发现；HTTP 整选在发布时定格为具体动作。
        if (plan.dynamic)
          return { system: ref.system, all: true, actions: [], writeConfirm: ref.writeConfirm }
        if (ref.all)
          return { system: ref.system, all: true, actions: plan.actions.map(action => action.code), writeConfirm: ref.writeConfirm }
        return { system: ref.system, actions: ref.actions, writeConfirm: ref.writeConfirm }
      })
    }

    const totalCapabilities = tools.length + skills.length
      + mcpServers.length
      + normalizedExternalSystems.reduce((sum, ref) => sum + Math.max(ref.actions.length, ref.all ? 1 : 0), 0)
    if (totalCapabilities > 60)
      throw new ConflictException('工作流引用的能力总数不能超过 60 个')

    return {
      name,
      description: stringField('description', 240),
      systemPrompt: stringField('systemPrompt', 12000),
      tools,
      skills,
      mcpServers,
      externalSystems: normalizedExternalSystems,
      allowedPaths,
      sandbox,
      mounts: [],
      ...(typeof input.model === 'string' ? { model: input.model.slice(0, 160) } : {}),
      ...(input.allowOutputExport === true ? { allowOutputExport: true } : {}),
      ...(Array.isArray(input.resources) && input.resources.length === 0 ? { resources: [] } : {}),
    }
  }

  private codeList(value: unknown, key: string, max: number): string[] {
    if (value === undefined)
      return []
    const label = DEFINITION_KEY_LABELS[key] ?? key
    if (!Array.isArray(value) || value.length > max)
      throw new ConflictException(`工作流${label}最多 ${max} 个，且必须是数组`)
    const codes = value.map((item) => {
      if (typeof item !== 'string' || !/^[a-z0-9][\w-]{1,79}$/i.test(item))
        throw new ConflictException(`工作流${label}中存在不合法的条目：${String(item)}`)
      return item
    })
    return [...new Set(codes)]
  }

  /**
   * 工作流只引用 MCP 服务，不再逐工具授权：
   * 工具白名单统一由服务自身的 `allowedTools` 决定，避免两层授权互相打架。
   * 旧定义里残留的 `tools` 字段会被忽略。
   */
  private mcpRefs(value: unknown): { server: string }[] {
    if (value === undefined)
      return []
    if (!Array.isArray(value))
      throw new ConflictException('MCP 服务引用格式不合法，必须是数组')
    return value.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        throw new ConflictException('MCP 服务引用必须是 { server } 对象')
      const record = item as Record<string, unknown>
      if (typeof record.server !== 'string' || !/^[a-z0-9][\w-]{1,79}$/i.test(record.server))
        throw new ConflictException('MCP 服务标识不合法')
      return { server: record.server }
    })
  }

  private extRefs(value: unknown): { system: string, actions: string[], all: boolean, writeConfirm: boolean }[] {
    if (value === undefined)
      return []
    if (!Array.isArray(value))
      throw new ConflictException('外部系统引用格式不合法，必须是数组')
    return value.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        throw new ConflictException('外部系统引用必须是 { system, actions } 或 { system, all } 对象')
      const record = item as Record<string, unknown>
      if (typeof record.system !== 'string' || !/^[a-z0-9][\w-]{1,79}$/i.test(record.system))
        throw new ConflictException('外部系统标识不合法')
      if (record.all !== undefined && typeof record.all !== 'boolean')
        throw new ConflictException(`外部系统 ${record.system} 的整选标记不合法`)
      const all = record.all === true
      if (record.actions !== undefined && !Array.isArray(record.actions))
        throw new ConflictException(`外部系统 ${record.system} 的动作列表不合法`)
      const actions = record.actions === undefined
        ? []
        : (record.actions as unknown[]).map((action) => {
            if (typeof action !== 'string' || action.length === 0 || action.length > 160)
              throw new ConflictException(`外部系统 ${record.system} 包含不合法的动作引用`)
            return action
          })
      if (actions.length > 40)
        throw new ConflictException(`外部系统 ${record.system} 的动作数超过上限 40 个`)
      if (!all && actions.length === 0)
        throw new ConflictException(`外部系统 ${record.system} 至少需要选择一个动作`)
      return {
        system: record.system,
        actions: [...new Set(actions)],
        all,
        // 预留字段：运行时不消费，保留只为兼容已发布的工作流定义
        writeConfirm: record.writeConfirm !== false,
      }
    })
  }

  private async enqueue(run: PiRunEntity, definition: Record<string, unknown>) {
    const secret = this.assertRuntimeConfigured()

    const payload = {
      runId: run.id,
      userId: run.userId,
      tenantId: run.tenantId,
      workflowName: run.workflowName,
      workflowVersion: run.workflowVersion,
      task: run.task,
      model: run.modelRef,
      definition,
      authorization: { ...run.authorizationSnapshot, expiresAt: new Date(Date.now() + 900000).toISOString() },
      ...(run.runtimeStateRef
        ? { recovery: { version: 1, attempt: run.resumeCount, runtimeStateRef: run.runtimeStateRef, budget: run.executionBudget } }
        : {}),
    }
    const signature = createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex')
    await this.queue.add({ ...payload, signature }, {
      jobId: run.resumeCount ? `${run.id}:resume:${run.resumeCount}` : run.id,
      attempts: 5,
      backoff: { type: 'exponential', delay: 1500 },
      removeOnComplete: false,
      removeOnFail: false,
    })
    await this.runRepository.update({ id: run.id }, { dispatchedAt: new Date() })
  }

  private assertRuntimeConfigured() {
    const secret = env('PI_RUNTIME_TASK_SECRET', '')
    if (!secret)
      throw new ServiceUnavailableException('PI_RUNTIME_TASK_SECRET 未配置')
    return secret
  }

  /**
   * 校验「代他人提交」资格：超管，或限定在已登记课程内的课程管理者。
   *
   * 课程评测中管理员会以执行人身份启动上传者的任务，此时 run 归属仍是管理员，
   * 但资源登记在上传者租户下。为避免普通用户凭他人资源 ID 越权读取，
   * 非超管必须同时具有查看及对应操作权限，且资源或运行属于对应课程；
   * 访问他人课程还必须具有“管理所有课程”的数据范围权限。
   */
  private async authorizeProxySubmission(operatorId: number, teaching?: { runId?: string, taskId?: number, ownerId?: number, resourceIds?: string[] }) {
    if (teaching?.runId && await this.canManageRuns(operatorId)) {
      await this.getRun(teaching.runId, operatorId)
      return
    }
    const roleIds = await this.filePermissions.getLimitedRoleIds(operatorId)
    if (roleIds === null)
      return
    if (teaching) {
      const permissions = await this.menus.getPermissions(operatorId)
      const canManage = permissions.includes('agent-app:teaching:manage')
      const canAct = canManage || permissions.includes('agent-app:teaching:evaluate')
      if ((canManage || permissions.includes('agent-app:teaching:list')) && canAct) {
        const tasks: Array<{ created_by: number }> = teaching.runId
          ? await this.dataSource.query('SELECT created_by FROM teaching_tasks WHERE run_id=$1 LIMIT 1', [teaching.runId])
          : teaching.resourceIds?.length === 1
            ? await this.dataSource.query('SELECT created_by FROM teaching_tasks WHERE id=$1 AND created_by=$2 AND resource_id=$3 LIMIT 1', [teaching.taskId, teaching.ownerId, teaching.resourceIds[0]])
            : []
        if (tasks.some(task => task.created_by === operatorId || permissions.includes('agent-app:teaching:manage')))
          return
      }
    }
    throw new ForbiddenException('无权以他人身份提交资源任务')
  }

  private async canManageRuns(userId: number): Promise<boolean> {
    return (await this.menus.getPermissions(userId)).includes('pi-workflow:run:manage')
  }

  private async runUserNames(runs: Array<{ userId: number }>) {
    const ids = [...new Set(runs.map(run => run.userId))]
    const users: Array<{ id: number, name: string }> = ids.length
      ? await this.dataSource.query('SELECT id, COALESCE(NULLIF(nickname, \'\'), username) AS name FROM sys_user WHERE id = ANY($1::integer[])', [ids])
      : []
    return new Map(users.map(user => [Number(user.id), user.name]))
  }

  async listRuns(userId: number, page = 1, pageSize = 20) {
    const scope = await this.scopes.resolve(userId)
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 || !Number.isSafeInteger(pageSize) || pageSize < 1)
      throw new BadRequestException('分页参数不合法')
    const manageAll = await this.canManageRuns(userId)
    const [items, totalItems] = await this.runRepository.findAndCount({
      where: manageAll ? {} : { tenantId: scope.tenantId, userId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: Math.min(pageSize, 100),
      select: ['id', 'userId', 'tenantId', 'workflowName', 'workflowVersion', 'status', 'modelRef', 'result', 'error', 'createdAt', 'updatedAt'],
    })
    const users = await this.runUserNames(items)
    return { items: items.map(run => ({ ...run, userName: users.get(run.userId) || '未记录用户名称' })), totalItems, page, pageSize }
  }

  async getRun(runId: string, userId: number) {
    const scope = await this.scopes.resolve(userId)
    const manageAll = await this.canManageRuns(userId)
    const run = await this.runRepository.findOne({ where: manageAll ? { id: runId } : { id: runId, tenantId: scope.tenantId, userId } })
    if (!run)
      throw new NotFoundException('运行记录不存在')
    const users = await this.runUserNames([run])
    return { ...this.publicRun(run), userName: users.get(run.userId) || '未记录用户名称' }
  }

  async cancel(runId: string, userId: number, actorId = userId) {
    if (actorId !== userId)
      await this.authorizeProxySubmission(actorId, { runId })
    const original = await this.getRun(runId, userId)
    await this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId, tenantId: original.tenantId, userId: original.userId }, lock: { mode: 'pessimistic_write' } })
      if (!run)
        throw new NotFoundException('运行记录不存在')
      if (![PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING, PiRunStatus.INTERRUPTED].includes(run.status))
        return
      if (!run.cancelRequestedAt) {
        await manager.update(PiRunEntity, { id: run.id }, { cancelRequestedAt: new Date() })
        await manager.insert(PiRunEventEntity, {
          runId,
          eventKey: `cancel-request:${runId}`,
          type: 'cancel_requested',
          payload: { userId: run.userId, actorId },
        })
      }
      if (run.status === PiRunStatus.QUEUED || run.status === PiRunStatus.INTERRUPTED || run.status === PiRunStatus.RECOVERING)
        await this.setTerminal(run, PiRunStatus.CANCELLED, null, '用户已取消', manager)
    })
    return this.getRun(runId, userId)
  }

  /** All adapters resume the same platform run; the original user remains its execution identity. */
  async resume(runId: string, userId: number, requestId: string, actorId = userId) {
    if (actorId !== userId)
      await this.authorizeProxySubmission(actorId, { runId })
    const original = await this.getRun(runId, userId)
    userId = original.userId
    assertPiSubmissionAllowed()
    const { run, definition } = await this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId, userId }, lock: { mode: 'pessimistic_write' } })
      if (!run)
        throw new NotFoundException('运行记录不存在')
      const workflow = await manager.findOne(PiWorkflowEntity, { where: { name: run.workflowName, version: run.workflowVersion } })
      if (!workflow)
        throw new ConflictException('原工作流版本已不可用')
      const eventKey = `action:resume:${requestId}`
      if (await manager.findOne(PiRunEventEntity, { where: { runId, eventKey } }))
        return { run, definition: workflow.definition }
      if (run.status === PiRunStatus.RECOVERING) {
        await manager.insert(PiRunEventEntity, { runId, eventKey, type: 'recovering', payload: { actorId, executionUserId: run.userId, resumeCount: run.resumeCount, merged: true } })
        return { run, definition: workflow.definition }
      }
      if (run.status !== PiRunStatus.INTERRUPTED || !run.runtimeStateRef || run.cancelRequestedAt
        || run.interruptionCode === 'RECOVERY_RECONCILIATION_REQUIRED' || run.recoveryStorage?.purged === true
        || ['inspect_requested', 'purge_requested', 'delivery_requested', 'working'].includes(String(run.recoveryStorage?.status))) {
        throw new ConflictException('当前任务不可继续，请查看中断原因')
      }
      assertPiWorkflowAllowed(run.workflowName)
      const scope = await this.scopes.resolve(run.userId)
      await this.models.authorize(run.modelRef, run.userId)
      const capability = await this.resolveCapabilities(workflow.definition, scope)
      if (!isDeepStrictEqual(capability.snapshot, run.configSnapshot))
        throw new ConflictException('原技能或工具配置已变化，不能直接继续任务')
      for (const grant of (run.authorizationSnapshot.resources ?? []) as PiResourceGrant[])
        await this.resources.read(grant, run.userId)
      if (run.interruptionCode === 'RECOVERY_BUDGET_EXHAUSTED') {
        const currentWorkflow = await manager.findOne(PiWorkflowEntity, { where: { name: run.workflowName }, order: { version: 'DESC' } })
        const timeWindowMs = Number(((currentWorkflow ?? workflow).definition.sandbox as { timeoutSec: number }).timeoutSec) * 1000
        const budget = run.executionBudget ?? {}
        // Preserve cumulative consumption. Each explicit continuation grants one
        // current workflow time allocation and one standard tool/model allocation.
        const add = (limit: string, used: string, increment: number) => {
          const value = Math.max(Number(budget[limit] ?? increment), Number(budget[used] ?? 0)) + increment
          if (!Number.isSafeInteger(value) || value > 2147483647)
            throw new ConflictException('任务累计执行限制已达上限，请重新运行')
          return value
        }
        run.executionBudget = {
          ...budget,
          maxDurationMs: add('maxDurationMs', 'elapsedMs', timeWindowMs),
          maxToolCalls: add('maxToolCalls', 'toolCalls', TOOL_CALLS_PER_SEGMENT),
          maxModelGenerations: add('maxModelGenerations', 'modelGenerations', MODEL_GENERATIONS_PER_SEGMENT),
        }
      }
      run.status = PiRunStatus.RECOVERING
      run.resumeCount += 1
      run.dispatchedAt = null
      run.executionId = null
      run.leaseExpiresAt = null
      run.error = null
      await manager.save(run)
      await manager.insert(PiRunEventEntity, { runId, eventKey, type: 'recovering', payload: { actorId, executionUserId: run.userId, resumeCount: run.resumeCount, extendedBudget: run.interruptionCode === 'RECOVERY_BUDGET_EXHAUSTED', executionBudget: run.executionBudget } })
      return { run, definition: workflow.definition }
    })
    if (run.status === PiRunStatus.RECOVERING && !run.dispatchedAt) {
      try {
        await this.enqueue(run, definition)
      }
      catch (error) {
        this.logger.warn(`recovery dispatch deferred: run=${run.id}`)
      }
    }
    return this.getRun(runId, userId)
  }

  async claimRun(runId: string, executionId: string, job: PiRunJob, recoveryProtocol?: number) {
    if (job.runId !== runId || !this.verifyJob(job))
      throw new ConflictException('任务声明不合法')
    const expiry = Date.parse(String(job.authorization?.expiresAt))
    const expired = !Number.isFinite(expiry) || expiry <= Date.now()
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      if (!run)
        throw new NotFoundException('运行记录不存在')
      if (run.runtimeStateRef && (recoveryProtocol !== 1 || job.recovery?.version !== 1
        || job.recovery.runtimeStateRef !== run.id)) {
        throw new ConflictException('Worker 不支持本任务的恢复协议')
      }
      if (run.userId !== job.userId || run.tenantId !== job.tenantId || run.workflowName !== job.workflowName
        || run.workflowVersion !== job.workflowVersion || run.modelRef !== job.model || run.task !== job.task) {
        throw new ConflictException('任务声明与租户范围不一致')
      }
      const { expiresAt, ...authorization } = job.authorization
      const workflow = await manager.findOne(PiWorkflowEntity, { where: { name: run.workflowName, version: run.workflowVersion } })
      if (!isDeepStrictEqual(authorization, run.authorizationSnapshot) || !isDeepStrictEqual(job.definition, workflow?.definition))
        throw new ConflictException('任务声明与授权策略不一致')
      if ((job.recovery?.attempt ?? 0) !== run.resumeCount)
        throw new ConflictException('任务派发版本已失效')
      if (![PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING].includes(run.status))
        return { acquired: false, terminal: true, status: run.status }
      if (expired) {
        if (await this.suspendDispatch(run.id, 'DECLARATION_EXPIRED', '恢复声明已过期，请重新继续', manager))
          return { acquired: false, terminal: true, status: PiRunStatus.INTERRUPTED }
        if (run.status === PiRunStatus.QUEUED) {
          await this.recordControlError(run.id, `platform:declaration-expired:${run.id}`, {
            code: 'DECLARATION_EXPIRED',
            category: 'platform',
            message: '任务声明在执行前已过期',
            phase: 'claim',
          }, manager)
          await this.setTerminal(run, PiRunStatus.FAILED, null, '任务声明在执行前已过期', manager)
        }
        return { acquired: false, terminal: run.status === PiRunStatus.QUEUED, status: run.status }
      }
      try {
        await this.scopes.resolve(run.userId)
        await this.models.authorize(job.model, job.userId)
      }
      catch (error) {
        if (await this.suspendDispatch(run.id, 'AUTHORIZATION_REVOKED', '原执行用户授权未通过，恢复授权后可继续', manager))
          return { acquired: false, terminal: true, status: PiRunStatus.INTERRUPTED }
        if (run.status === PiRunStatus.QUEUED) {
          await manager.insert(PiRunEventEntity, {
            runId,
            eventKey: `authorization-denied:${runId}`,
            type: 'authorization',
            payload: { decision: 'deny', reason: 'model-policy', userId: run.userId },
          })
          await this.recordControlError(run.id, `platform:model-policy-denied:${run.id}`, {
            code: 'MODEL_POLICY_DENIED',
            category: 'auth',
            message: error instanceof Error ? error.message : String(error),
            phase: 'claim',
            ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
          }, manager)
          await this.setTerminal(run, PiRunStatus.FAILED, null, '任务模型授权未通过', manager)
        }
        return { acquired: false, terminal: run.status === PiRunStatus.QUEUED, status: run.status }
      }
      if (run.status === PiRunStatus.RUNNING && run.executionId !== executionId)
        return { acquired: false, terminal: false, status: run.status }
      if (run.cancelRequestedAt)
        return { acquired: false, terminal: false, cancelRequested: true }
      const leaseExpiresAt = new Date(Date.now() + 60000)
      await manager.update(PiRunEntity, { id: run.id }, { status: PiRunStatus.RUNNING, executionId, leaseExpiresAt })
      if (run.status === PiRunStatus.QUEUED || run.status === PiRunStatus.RECOVERING) {
        await manager.insert(PiRunEventEntity, {
          runId,
          eventKey: `started:${runId}:${run.resumeCount}`,
          type: 'started',
          payload: { status: PiRunStatus.RUNNING, executionId },
        })
        await manager.insert(PiRunEventEntity, {
          runId,
          eventKey: `authorization:${runId}:${run.resumeCount}`,
          type: 'authorization',
          payload: { decision: 'allow', phase: 'execution', userId: run.userId, workflowVersion: run.workflowVersion, capabilities: job.authorization.capabilities },
        })
      }
      return { acquired: true, terminal: false, cancelRequested: false, leaseExpiresAt }
    })
  }

  async rerun(runId: string, userId: number, requestId: string) {
    const original = await this.getRun(runId, userId)
    if ([PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING, PiRunStatus.INTERRUPTED].includes(original.status))
      throw new ConflictException('原任务仍可执行，请先继续或取消原任务')
    const grants = (original.authorizationSnapshot.resources ?? []) as PiResourceGrant[]
    const owners = [...new Set(grants.map(grant => grant.ownerId ?? original.userId))]
    if (owners.length > 1)
      throw new ConflictException('多归属资源请通过原业务入口重新提交')
    const run = await this.submit({ workflow: original.workflowName, task: original.task, idempotency_key: createHash('sha256').update(`rerun:${runId}:${requestId}`).digest('hex'), resource_ids: grants.map(grant => grant.id), allow_output_export: original.authorizationSnapshot.allowOutputExport === true }, userId, { resourceOwnerId: owners[0] ?? userId, sourceRunId: original.id })
    await this.eventRepository.createQueryBuilder().insert().into(PiRunEventEntity).values({
      runId,
      eventKey: `action:rerun:${requestId}`,
      type: 'rerun_created',
      payload: { actorId: userId, newRunId: run.id },
    }).orIgnore().execute()
    return run
  }

  async retryDelivery(runId: string, userId: number, requestId: string, actorId = userId) {
    if (actorId !== userId)
      await this.authorizeProxySubmission(actorId, { runId })
    const original = await this.getRun(runId, userId)
    await this.scopes.resolve(original.userId)
    return this.requestRecoveryData(runId, 'delivery', actorId, requestId, false, original.userId)
  }

  async requestRecoveryData(runId: string, action: 'inspect' | 'purge' | 'delivery', actorId: number, requestId: string, confirm: boolean, executionUserId = actorId) {
    if (actorId !== executionUserId)
      await this.authorizeProxySubmission(actorId, { runId })
    const original = await this.getRun(runId, executionUserId)
    if (action === 'purge' && !confirm)
      throw new BadRequestException('清理不可恢复，必须显式确认')
    const run = await this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId, userId: original.userId, tenantId: original.tenantId }, lock: { mode: 'pessimistic_write' } })
      if (!run?.runtimeStateRef)
        throw new NotFoundException('恢复记录不存在')
      const eventKey = `action:${action}:${requestId}`
      if (await manager.findOne(PiRunEventEntity, { where: { runId, eventKey } }))
        return run
      if ([PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING].includes(run.status)
        || ['inspect_requested', 'purge_requested', 'delivery_requested', 'working'].includes(String(run.recoveryStorage?.status))) {
        throw new ConflictException('任务正在执行、恢复或处理管理操作')
      }
      if (action === 'delivery' && (run.status !== PiRunStatus.SUCCEEDED || run.authorizationSnapshot.allowOutputExport !== true
        || run.recoveryStorage?.purged === true || !Array.isArray(run.result?.artifacts))) {
        throw new ConflictException('只有保留恢复数据且具备原导出授权的成功报告可以补交附件')
      }
      if (action === 'purge') {
        const pending = await manager.query('SELECT 1 FROM platform.pi_tool_executions WHERE run_id=$1 AND status IN (\'running\',\'unknown\') LIMIT 1', [runId])
        if (pending.length || run.interruptionCode === 'RECOVERY_RECONCILIATION_REQUIRED')
          throw new ConflictException('存在结果不明的操作，不能清理')
      }
      run.recoveryStorage = { ...run.recoveryStorage, status: `${action}_requested`, requestId, actorId, action }
      await manager.save(run)
      await manager.insert(PiRunEventEntity, { runId, eventKey, type: 'recovery_data_requested', payload: { actorId, action } })
      return run
    })
    await this.dispatchMaintenance(run)
    return this.publicRun(run)
  }

  @Interval(15000)
  async recoverMaintenance() {
    if (!env('PI_RUNTIME_TASK_SECRET', ''))
      return
    const pending = await this.runRepository.createQueryBuilder('run')
      .where('run.recovery_storage->>\'status\' IN (\'inspect_requested\',\'purge_requested\',\'delivery_requested\',\'working\')')
      .take(100)
      .getMany()
    for (const run of pending) {
      if (run.recoveryStorage?.status === 'working' && Number(run.recoveryStorage.leaseUntil) > Date.now())
        continue
      try {
        await this.dispatchMaintenance(run)
      }
      catch {
        this.logger.warn(`recovery administration dispatch deferred: run=${run.id}`)
      }
    }
  }

  private async dispatchMaintenance(run: PiRunEntity) {
    const action = run.recoveryStorage?.action as 'inspect' | 'purge' | 'delivery'
    const requestId = String(run.recoveryStorage?.requestId)
    if (!['inspect', 'purge', 'delivery'].includes(action) || !/^[\w.:-]{8,120}$/.test(requestId))
      return
    const jobId = `maintenance:${run.id}:${action}:${requestId}`
    const existing = await this.queue.getJob(jobId)
    if (existing) {
      const state = await existing.getState()
      if ((state === 'failed' || state === 'completed') && ['working', `${action}_requested`].includes(String(run.recoveryStorage?.status)))
        await existing.remove()
      else return
    }
    const workflow = await this.workflowRepository.findOneByOrFail({ name: run.workflowName, version: run.workflowVersion })
    const payload = { runId: run.id, userId: run.userId, tenantId: run.tenantId, workflowName: run.workflowName, workflowVersion: run.workflowVersion, task: run.task, model: run.modelRef, definition: workflow.definition, authorization: run.authorizationSnapshot, maintenance: { action, requestId, ...(action === 'delivery' ? { paths: run.result!.artifacts as string[] } : {}) } }
    const signature = createHmac('sha256', this.assertRuntimeConfigured()).update(JSON.stringify(payload)).digest('hex')
    await this.queue.add('recovery-maintenance', { ...payload, signature }, { jobId, attempts: 3, backoff: { type: 'fixed', delay: 65000 }, removeOnComplete: false, removeOnFail: false })
  }

  async claimMaintenance(runId: string, executionId: string, job: PiRunJob) {
    if (!this.verifyJob(job) || job.runId !== runId || !job.maintenance)
      throw new ConflictException('管理任务声明不合法')
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      const storage = run?.recoveryStorage
      if (!run || storage?.requestId !== job.maintenance.requestId || storage.action !== job.maintenance.action
        || run.userId !== job.userId || run.tenantId !== job.tenantId || [PiRunStatus.RUNNING, PiRunStatus.RECOVERING, PiRunStatus.QUEUED].includes(run.status)) {
        throw new ConflictException('管理任务已失效')
      }
      if (['purged', 'inspected', 'delivered'].includes(String(storage.status)))
        return { acquired: false }
      if (storage.status === 'working' && Number(storage.leaseUntil) > Date.now())
        throw new ConflictException('管理任务租约仍有效')
      run.recoveryStorage = { ...storage, status: 'working', executionId, leaseUntil: Date.now() + 600000 }
      await manager.save(run)
      return { acquired: true }
    })
  }

  async finishMaintenance(runId: string, executionId: string, requestId: string, result: Record<string, unknown>) {
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      const storage = run?.recoveryStorage
      if (!run || storage?.requestId !== requestId || storage.executionId !== executionId)
        throw new ConflictException('管理任务租约已失效')
      const eventKey = `maintenance-result:${requestId}`
      if (await manager.findOne(PiRunEventEntity, { where: { runId, eventKey } }))
        return { accepted: true }
      const sizes = Object.fromEntries(['sessionBytes', 'workspaceBytes', 'jobBytes'].map((key) => {
        const value = result[key] ?? 0
        if (!Number.isSafeInteger(value) || Number(value) < 0)
          throw new BadRequestException('占用统计不合法')
        return [key, value]
      }))
      run.recoveryStorage = { ...storage, ...(storage.action === 'delivery' ? {} : sizes), status: result.error ? 'error' : storage.action === 'purge' ? 'purged' : storage.action === 'delivery' ? 'delivered' : 'inspected', purged: storage.purged === true || result.purged === true || (!result.error && storage.action === 'purge'), error: result.error ? String(result.error).slice(0, 500) : null, measuredAt: new Date().toISOString() }
      await manager.save(run)
      await manager.insert(PiRunEventEntity, { runId, eventKey, type: 'recovery_data_result', payload: this.redact(run.recoveryStorage) })
      return { accepted: true }
    })
  }

  async heartbeat(runId: string, executionId: string) {
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      if (!run || run.executionId !== executionId || run.status !== PiRunStatus.RUNNING
        || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date()) {
        throw new ConflictException('运行时执行租约已失效')
      }
      try {
        await this.scopes.resolve(run.userId)
      }
      catch (error) {
        await this.recordControlError(run.id, `platform:authorization-revoked:${run.id}`, {
          code: 'AUTHORIZATION_REVOKED',
          category: 'auth',
          message: error instanceof Error ? error.message : String(error),
          phase: 'heartbeat',
          ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
        }, manager)
        await this.setTerminal(run, PiRunStatus.CANCELLED, null, '平台用户授权已失效', manager)
        return { cancelRequested: true, leaseExpiresAt: new Date() }
      }
      const leaseExpiresAt = new Date(Date.now() + 60000)
      await manager.update(PiRunEntity, { id: runId }, { leaseExpiresAt })
      return { cancelRequested: !!run.cancelRequestedAt, leaseExpiresAt }
    })
  }

  async sandboxCleanupPolicy(runId: string, executionId: string) {
    const run = await this.runRepository.findOne({ where: { id: runId } })
    // A stale execution label is expected after takeover. Keep the shared sandbox
    // until an explicit cancellation or an administrator's recovery-data purge.
    if (run?.runtimeStateRef && !run.cancelRequestedAt && run.recoveryStorage?.purged !== true)
      return { removable: false }
    return { removable: !run || run.executionId !== executionId || run.status !== PiRunStatus.RUNNING
      || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date() }
  }

  async saveArtifact(runId: string, executionId: string, path: string, contentBase64: string) {
    // 产物路径允许非 ASCII（业务约定目录名含中文，如「课程评测/课程名_时间戳/」），
    // 但要排除控制字符与跨平台危险字符，并保证每段非空、非 . / ..
    // 控制字符用码点判断而非正则字面量，避免落入 no-control-regex 规则。
    const hasControlChar = [...(path ?? '')].some((ch) => {
      const code = ch.codePointAt(0) ?? 0
      return code <= 0x1F || code === 0x7F
    })
    if (!path || path.startsWith('/') || hasControlChar || /[\\:*?"<>|]/.test(path)
      || Buffer.byteLength(path, 'utf8') > 1024
      || path.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new BadRequestException('产物路径不合法')
    }
    const content = Buffer.from(contentBase64, 'base64')
    // 单文件 64MiB / 任务合计 128MiB（2026-11-08 放宽，原 2MiB/10MiB 不足以容纳抽帧 zip 整包导出）
    if (content.length > 64 * 1024 * 1024 || content.toString('base64') !== contentBase64)
      throw new BadRequestException('产物超过大小上限，或内容不是合法的 base64')
    const sha256 = createHash('sha256').update(content).digest('hex')
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      const delivery = run?.status === PiRunStatus.SUCCEEDED && run.recoveryStorage?.action === 'delivery'
        && run.recoveryStorage.status === 'working' && run.recoveryStorage.executionId === executionId
        && Number(run.recoveryStorage.leaseUntil) > Date.now() && run.recoveryStorage.purged !== true
        && Array.isArray(run.result?.artifacts) && run.result.artifacts.some(item => item === path || item === `/workspace/out/${path}`)
      const executing = run?.executionId === executionId && run.status === PiRunStatus.RUNNING && !run.cancelRequestedAt
        && run.leaseExpiresAt && run.leaseExpiresAt > new Date()
      if (!run || (!delivery && !executing) || run.authorizationSnapshot.allowOutputExport !== true) {
        throw new ConflictException('产物授权已失效')
      }
      await this.scopes.resolve(run.userId)
      const [prior] = await manager.query('SELECT sha256 FROM platform.pi_artifacts WHERE run_id=$1 AND path=$2', [runId, path])
      if (prior) {
        if (prior.sha256 !== sha256)
          throw new ConflictException('产物不允许覆盖')
        return { path, size: content.length, sha256, duplicate: true }
      }
      const [limits] = await manager.query('SELECT count(*) AS count, COALESCE(sum(size),0) AS size FROM platform.pi_artifacts WHERE run_id=$1', [runId])
      if (Number(limits.count) >= 10 || Number(limits.size) + content.length > 128 * 1024 * 1024)
        throw new ConflictException('任务产物数量或总大小超过上限')
      await manager.query('INSERT INTO platform.pi_artifacts (run_id,path,size,sha256,content) VALUES ($1,$2,$3,$4,$5)', [runId, path, content.length, sha256, sealPiArtifact(contentBase64, this.assertRuntimeConfigured())])
      await manager.insert(PiRunEventEntity, {
        runId,
        eventKey: `artifact:${createHash('sha256').update(path).digest('hex')}`,
        type: 'artifact_saved',
        payload: { path, size: content.length, sha256 },
      })
      return { path, size: content.length, sha256, duplicate: false }
    })
  }

  async listArtifacts(runId: string, userId: number) {
    await this.getRun(runId, userId)
    return this.dataSource.query('SELECT id,path,size,sha256,created_at AS "createdAt" FROM platform.pi_artifacts WHERE run_id=$1 ORDER BY path', [runId])
  }

  async downloadArtifact(runId: string, artifactId: string, userId: number) {
    await this.getRun(runId, userId)
    const [artifact] = await this.dataSource.query('SELECT id,path,size,sha256,content FROM platform.pi_artifacts WHERE run_id=$1 AND id=$2', [runId, artifactId])
    if (!artifact)
      throw new NotFoundException('产物不存在')
    const content = Buffer.from(openPiArtifact(artifact.content, this.assertRuntimeConfigured()), 'base64')
    if (content.length !== artifact.size || createHash('sha256').update(content).digest('hex') !== artifact.sha256)
      throw new ServiceUnavailableException('产物完整性校验失败')
    return { path: artifact.path, size: artifact.size, sha256: artifact.sha256, content: content.toString('base64') }
  }

  /**
   * 按产物相对路径读取产物（服务端归档场景，不校验调用方 userId）。
   * result.artifacts 里的路径可能是相对路径或带 /workspace/out/ 前缀，这里两者都匹配。
   * 返回结构与 downloadArtifact 一致：{ path, size, sha256, content(base64) }。
   */
  async readArtifactByPath(runId: string, path: string) {
    const [artifact] = await this.dataSource.query(
      'SELECT path,size,sha256,content FROM platform.pi_artifacts WHERE run_id=$1 AND (path=$2 OR path=$3)',
      [runId, path, path.startsWith('/workspace/out/') ? path : `/workspace/out/${path}`],
    )
    if (!artifact)
      throw new NotFoundException('产物不存在')
    const content = Buffer.from(openPiArtifact(artifact.content, this.assertRuntimeConfigured()), 'base64')
    if (content.length !== artifact.size || createHash('sha256').update(content).digest('hex') !== artifact.sha256)
      throw new ServiceUnavailableException('产物完整性校验失败')
    return { path: artifact.path, size: artifact.size, sha256: artifact.sha256, content: content.toString('base64') }
  }

  async writeBackArtifact(runId: string, artifactId: string, userId: number) {
    const run = await this.getRun(runId, userId)
    if (run.status !== PiRunStatus.SUCCEEDED || run.authorizationSnapshot.allowOutputExport !== true)
      throw new ConflictException('只有任务成功且具备原导出授权的产物可以写回')
    const [prior] = await this.dataSource.query('SELECT object_key FROM platform.pi_artifacts WHERE id=$1 AND run_id=$2', [artifactId, runId])
    if (prior?.object_key)
      return { objectKey: prior.object_key }
    const artifact = await this.downloadArtifact(runId, artifactId, userId)
    const key = `pi-output/${run.userId}/${runId}/${artifactId}/${artifact.path}`
    const result = await this.resources.writeOutput(key, Buffer.from(artifact.content, 'base64'), run.userId)
    await this.dataSource.query('UPDATE platform.pi_artifacts SET object_key=$1 WHERE id=$2 AND run_id=$3', [key, artifactId, runId])
    return result
  }

  async readResource(runId: string, executionId: string, resourceId: string) {
    const run = await this.runRepository.findOne({ where: { id: runId, executionId, status: PiRunStatus.RUNNING } })
    if (!run || run.cancelRequestedAt || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date())
      throw new ConflictException('输入文件授权已失效')
    const grants = run.authorizationSnapshot.resources as PiResourceGrant[]
    const grant = grants?.find(item => item.id === resourceId)
    if (!grant)
      throw new NotFoundException('输入文件未授权给当前任务')
    await this.scopes.resolve(run.userId)
    return this.resources.read(grant, run.userId)
  }

  async authorizeModel(runId: string, executionId: string) {
    const run = await this.runRepository.findOne({ where: { id: runId, executionId, status: PiRunStatus.RUNNING } })
    if (!run || run.cancelRequestedAt || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date())
      throw new ConflictException('任务模型授权已失效')
    await this.scopes.resolve(run.userId)
    const policy = await this.models.authorize(run.modelRef, run.userId)
    if (!run.modelRef.startsWith('newapi/'))
      return policy
    // 网关模型固定使用任务发起人名下的默认密钥（平台下发，白名单随授权收敛）
    const credential = await this.keys.workflowKeyFor(run.userId)
    return { ...policy, apiKey: credential.key }
  }

  async events(runId: string, userId: number, after?: string) {
    if (after !== undefined && (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))))
      throw new BadRequestException('事件游标不合法')
    await this.getRun(runId, userId)
    const query = this.eventRepository.createQueryBuilder('event')
      .where('event.runId = :runId', { runId })
      .orderBy('event.id', 'ASC')
    if (after)
      query.andWhere('event.id > :after', { after: Number(after) })
    return query.take(500).getMany()
  }

  async recordRuntimeEvent(runId: string, event: RuntimeEventDto, identity: { userId: number, tenantId: string | null }) {
    const allowedEvents = new Set(['interrupted', 'session_started', 'session_message', 'session_finished', 'assistant_progress', 'execution_snapshot', 'tool_started', 'tool_completed', 'authorization', 'execution_error', 'completed', 'failed', 'cancelled'])
    if (!allowedEvents.has(event.type))
      throw new ConflictException('不支持的运行事件类型')
    const payload = this.redact(event.payload)
    if (event.type === 'assistant_progress' && payload.mode === 'append') {
      payload.text = '[REDACTED LEGACY TEXT FRAGMENT]'
      payload.mode = 'replace'
    }
    return this.dataSource.transaction(async (manager) => {
      const run = await manager.findOne(PiRunEntity, { where: { id: runId }, lock: { mode: 'pessimistic_write' } })
      if (!run)
        throw new NotFoundException('运行记录不存在')
      if (run.userId !== identity.userId || run.tenantId !== identity.tenantId || run.executionId !== event.execution_id)
        throw new ConflictException('运行时身份与任务执行不匹配')
      const duplicate = await manager.findOne(PiRunEventEntity, { where: { runId, eventKey: event.event_key } })
      if (duplicate)
        return { accepted: true, duplicate: true }
      if (run.status !== PiRunStatus.RUNNING || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date())
        throw new ConflictException('任务执行已不在活动状态')
      if (payload.budget !== undefined) {
        const budget = payload.budget as Record<string, unknown>
        if (!run.runtimeStateRef || !budget || budget.version !== 1
          || ['elapsedMs', 'toolCalls', 'modelGenerations'].some(key => !Number.isSafeInteger(budget[key])
            || Number(budget[key]) < Number(run.executionBudget?.[key] ?? 0))) {
          throw new BadRequestException('累计预算快照不合法')
        }
        run.executionBudget = { ...run.executionBudget, elapsedMs: budget.elapsedMs, toolCalls: budget.toolCalls, modelGenerations: budget.modelGenerations }
        await manager.update(PiRunEntity, { id: runId }, { executionBudget: run.executionBudget })
      }
      if (event.type === 'interrupted') {
        if (run.cancelRequestedAt) {
          await this.setTerminal(run, PiRunStatus.CANCELLED, null, '用户已取消', manager, event.event_key)
          return { accepted: true, duplicate: false }
        }
        if (!run.runtimeStateRef || payload.runtimeStateRef !== run.id)
          throw new ConflictException('恢复状态引用与任务不一致')
        await manager.update(PiRunEntity, { id: runId }, {
          status: PiRunStatus.INTERRUPTED,
          runtimeStateRef: run.id,
          interruptedAt: new Date(),
          interruptionCode: String(payload.code ?? 'WORKER_INTERRUPTED').slice(0, 60),
          leaseExpiresAt: null,
          executionBudget: run.executionBudget,
        })
        await manager.insert(PiRunEventEntity, { runId, eventKey: event.event_key, type: 'interrupted', payload })
        return { accepted: true, duplicate: false }
      }
      if (event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled') {
        const status = run.cancelRequestedAt || event.type === 'cancelled'
          ? PiRunStatus.CANCELLED
          : event.type === 'completed' ? PiRunStatus.SUCCEEDED : PiRunStatus.FAILED
        // completed 事件形如 { result: { summary, findings, artifacts }, model, usage... }；
        // 运行结果只保留模型上报的报告对象，避免多包一层导致前端拿不到 summary。
        const reported = payload.result
        const report = reported && typeof reported === 'object' && !Array.isArray(reported)
          ? reported as Record<string, unknown>
          : payload
        // 失败时 error 是结构化对象 { code, category, message, detail, stack }。
        // pi_runs.error 保持纯文本兼容旧读取，事件里额外保留 errorDetail 与 failingNodeId。
        const rawError = payload.error
        const errorDetail = rawError !== null && typeof rawError === 'object' && !Array.isArray(rawError)
          ? rawError as Record<string, unknown>
          : { code: 'RUNTIME_FAILED', category: 'internal', message: String(rawError ?? '运行失败') }
        const errorMessage = typeof errorDetail.message === 'string' && errorDetail.message !== ''
          ? errorDetail.message
          : String(rawError ?? '运行失败')
        const extra = status === PiRunStatus.SUCCEEDED
          ? null
          : {
              errorDetail,
              ...(typeof payload.failingNodeId === 'string' ? { failingNodeId: payload.failingNodeId } : {}),
            }
        await this.setTerminal(run, status, status === PiRunStatus.SUCCEEDED ? report : null, status === PiRunStatus.FAILED ? errorMessage : null, manager, event.event_key, extra)
        return { accepted: true, duplicate: false }
      }
      const saved = await manager.createQueryBuilder()
        .insert()
        .into(PiRunEventEntity)
        .values({ runId, eventKey: event.event_key, type: event.type, payload })
        .orIgnore()
        .returning(['id'])
        .execute()
      if (!saved.raw.length)
        return { accepted: true, duplicate: true }
      return { accepted: true, duplicate: false }
    })
  }

  /**
   * 控制面自身执行失败时补记一条「真实发生」的执行错误，避免运行记录链路在
   * 入队失败、租约过期、授权被拒等处无声断档。只在异常路径调用；
   * 确定性 eventKey + orIgnore 保证重复扫描不产生重复行。
   */
  private async recordControlError(runId: string, eventKey: string, error: {
    code: string
    category: string
    message: string
    phase: string
    stack?: string
  }, manager: EntityManager = this.dataSource.manager) {
    try {
      await manager.createQueryBuilder()
        .insert()
        .into(PiRunEventEntity)
        .values({
          runId,
          eventKey,
          type: 'execution_error',
          payload: redactPiAudit({ ...error }),
        })
        .orIgnore()
        .execute()
    }
    catch (cause) {
      this.logger.warn(`pi-runtime control error event skipped: run=${runId}, reason=${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  private async setTerminal(run: PiRunEntity, status: PiRunStatus, result: Record<string, unknown> | null, error: string | null, manager = this.dataSource.manager, eventKey = `terminal:${run.id}`, extra?: Record<string, unknown> | null) {
    if (!manager.queryRunner?.isTransactionActive) {
      await this.dataSource.transaction(transaction => this.setTerminal(run, status, result, error, transaction, eventKey, extra))
      return
    }
    const updated = await manager.createQueryBuilder()
      .update(PiRunEntity)
      .set({ status, result, error, leaseExpiresAt: null })
      .where('id = :id AND status IN (:...statuses)', {
        id: run.id,
        statuses: [PiRunStatus.QUEUED, PiRunStatus.RUNNING, PiRunStatus.RECOVERING, PiRunStatus.INTERRUPTED],
      })
      .execute()
    if (updated.affected) {
      await manager.insert(PiRunEventEntity, {
        runId: run.id,
        eventKey,
        type: status,
        payload: { status, error, result, ...(extra ?? {}) },
      })
    }
  }

  private redact(value: Record<string, unknown>): Record<string, unknown> {
    return redactPiAudit(value)
  }

  private publicRun(run: PiRunEntity) {
    const task = run.task.startsWith('pi-sealed:v1:') ? openPiTask(run.task, this.assertRuntimeConfigured()) : run.task
    return { ...run, task: this.redact({ text: task }).text as string, recovery: this.recoveryView(run) }
  }

  recoveryView(run: PiRunEntity | null) {
    if (!run)
      return null
    const reason = !run.runtimeStateRef
      ? '历史任务没有持久检查点，需要重新运行'
      : run.recoveryStorage?.purged === true
        ? '恢复数据已人工清理'
        : ['inspect_requested', 'purge_requested', 'delivery_requested', 'working'].includes(String(run.recoveryStorage?.status))
            ? '恢复数据管理操作进行中'
            : run.cancelRequestedAt
              ? '任务已取消'
              : run.interruptionCode === 'RECOVERY_RECONCILIATION_REQUIRED'
                ? '工具结果不明，需核对原操作；不能直接继续'
                : run.interruptionCode === 'RECOVERY_INCOMPATIBLE' ? '原执行契约已变化，需要恢复原配置后继续' : null
    return { available: !!run.runtimeStateRef && run.recoveryStorage?.purged !== true, canResume: run.status === PiRunStatus.INTERRUPTED && !reason, notice: run.interruptionCode === 'RECOVERY_BUDGET_EXHAUSTED'
      ? '执行时间或次数已用尽；继续时按当前工作流限制补充一段执行时间与次数，累计用量保留'
      : run.interruptionCode === 'RECOVERY_QUOTA_EXHAUSTED' ? '账号或上游额度不足，补充额度后可继续原任务' : null, canDeliver: run.status === PiRunStatus.SUCCEEDED && !!run.runtimeStateRef && !reason
        && run.authorizationSnapshot.allowOutputExport === true && Array.isArray(run.result?.artifacts) && run.result.artifacts.length > 0, reason, resumeCount: run.resumeCount ?? 0, interruptedAt: run.interruptedAt }
  }

  verifyJob(job: PiRunJob): boolean {
    const secret = env('PI_RUNTIME_TASK_SECRET', '')
    if (!secret || !job || typeof job.signature !== 'string' || !/^[a-f0-9]{64}$/.test(job.signature))
      return false
    const { signature, ...payload } = job
    const expected = createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex')
    const providedBuffer = Buffer.from(signature ?? '', 'hex')
    const expectedBuffer = Buffer.from(expected, 'hex')
    return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer)
  }
}
