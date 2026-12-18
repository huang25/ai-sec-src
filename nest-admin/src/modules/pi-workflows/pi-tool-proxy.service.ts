import type { PiExtSystemPlan } from '~/modules/pi-catalog/pi-ext-system.service'
import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { env } from '~/global/env'
import { PiExtSystemService } from '~/modules/pi-catalog/pi-ext-system.service'
import { mcpHeaders, PiMcpClient } from '~/modules/pi-catalog/pi-mcp-client'
import { PiMcpService } from '~/modules/pi-catalog/pi-mcp.service'
import { PiSkillService } from '~/modules/pi-catalog/pi-skill.service'
import { DOC_MCP_CONTEXT_HEADER, DOC_MCP_CONTEXT_TTL_MS, DOC_MCP_SERVER_CODE, isDocMcpEndpoint, signDocMcpContext } from './doc-mcp-context'
import { openPiArtifact, redactPiAudit, sealPiArtifact } from './pi-audit-security'
import { PiRunEventEntity } from './pi-run-event.entity'
import { PiRunEntity, PiRunStatus } from './pi-run.entity'
import { piToolName } from './pi-tool-name'
import { PiWorkflowEntity } from './pi-workflow.entity'

export interface PiToolManifestEntry {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** mcp / ext 由控制面代理；stdio 由运行时在沙箱内执行 */
  kind: 'mcp' | 'ext' | 'stdio'
  system: string
  target: string
}

export interface PiToolCallResult {
  text: string
  structured: unknown
  isError: boolean
}

/**
 * 工具代理执行器。
 *
 * - http / sse 型 MCP 与外部系统由控制面代跑：运行时只拿工具名与 schema，接触不到地址与凭据；
 * - stdio 型 MCP 不在本服务处理，运行时在沙箱内自行起进程；
 * - 每次调用都重新 tools/list，保证 allowedTools 的判定与对端一致（可在后续加短期缓存）。
 */
@Injectable()
export class PiToolProxyService {
  private readonly pending = new Map<string, Promise<PiToolCallResult>>()
  /** manifest 阶段单个整选 MCP 外部系统的握手 + tools/list 上限 */
  private static readonly MANIFEST_DISCOVERY_TIMEOUT_MS = 8000
  private readonly logger = new Logger(PiToolProxyService.name)
  constructor(
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    @InjectRepository(PiWorkflowEntity) private readonly workflows: Repository<PiWorkflowEntity>,
    @InjectRepository(PiRunEventEntity) private readonly events: Repository<PiRunEventEntity>,
    private readonly skills: PiSkillService,
    private readonly mcp: PiMcpService,
    private readonly ext: PiExtSystemService,
  ) {}

  /** 运行时启动时拉一次：注册哪些动态工具、写进沙箱的是哪份技能。 */
  async manifest(runId: string, executionId: string) {
    const { run, definition } = await this.context(runId, executionId)
    const mcpRefs = this.mcpRefs(definition.mcpServers)
    const extRefs = this.extRefs(definition.externalSystems)

    const tools: PiToolManifestEntry[] = []
    /** stdio 型的连接参数：只在这里下发，工具由运行时自己发现 */
    const stdioServers: {
      server: string
      command: string
      args: string[]
      env: Record<string, string>
      cwd: string
      allowedTools: string[]
      egressAllowlist: string[]
      timeoutSec: number
    }[] = []

    if (mcpRefs.length > 0) {
      const plans = await this.mcp.resolveForPlan(run.tenantId, mcpRefs.map(ref => ref.server))
      for (const plan of plans) {
        if (plan.type !== 'stdio')
          continue
        const config = plan.config
        const env: Record<string, string> = {}
        if (config.env && typeof config.env === 'object' && !Array.isArray(config.env)) {
          for (const [key, value] of Object.entries(config.env as Record<string, unknown>)) {
            if (typeof value === 'string')
              env[key] = value
          }
        }
        stdioServers.push({
          server: plan.code,
          command: typeof config.command === 'string' ? config.command : '',
          args: Array.isArray(config.args) ? (config.args as unknown[]).filter((arg): arg is string => typeof arg === 'string') : [],
          env,
          cwd: typeof config.cwd === 'string' && config.cwd !== '' ? config.cwd : `/mcp/${plan.code}`,
          allowedTools: plan.allowedTools,
          egressAllowlist: plan.egressAllowlist,
          timeoutSec: typeof config.timeoutSec === 'number' && config.timeoutSec > 0 ? config.timeoutSec : 300,
        })
      }

      const entries = await this.mcp.toolManifest(run.tenantId, mcpRefs.map(ref => ref.server))
      for (const entry of entries) {
        tools.push({
          name: piToolName('mcp', entry.server, entry.tool),
          description: entry.description || entry.title || entry.tool,
          inputSchema: entry.inputSchema ?? {},
          kind: 'mcp',
          system: entry.server,
          target: entry.tool,
        })
      }
    }

    if (extRefs.length > 0) {
      const plans = await this.ext.resolveForPlan(run.tenantId, extRefs)
      for (const plan of plans) {
        if (plan.dynamic)
          continue
        for (const action of plan.actions) {
          tools.push({
            name: piToolName('ext', plan.code, action.code),
            description: action.description || action.name || `${plan.code}/${action.code}`,
            inputSchema: this.ext.actionSchema(action),
            kind: 'ext',
            system: plan.code,
            target: action.code,
          })
        }
      }
      // 多个整选 MCP 并行发现，避免串行等待把启动拖过请求超时
      const dynamicEntries = await Promise.all(
        plans.filter(plan => plan.dynamic).map(plan => this.discoverExtEntries(plan)),
      )
      tools.push(...dynamicEntries.flat())
    }

    const skillCodes = Array.isArray(definition.skills)
      ? (definition.skills as unknown[]).filter((code): code is string => typeof code === 'string')
      : []
    const skillSnapshots = await this.skills.resolve(run.tenantId, skillCodes)

    return {
      tools,
      stdioServers,
      skills: skillSnapshots.map(skill => ({
        code: skill.code,
        description: skill.description,
        content: skill.content,
        files: skill.files,
        contentHash: skill.contentHash,
        // 透传出网名单：运行时据此决定沙箱是否 --network bridge。
        // 该技能声明了出网域名（非空）时，所在运行允许出网，否则沙箱完全断网。
        egressAllowlist: skill.egressAllowlist ?? [],
      })),
    }
  }

  /** 代理一次工具调用。模型参数只作为业务入参，不能影响目标地址。 */
  async call(runId: string, executionId: string, tool: string, args: Record<string, unknown>, logicalCallId?: string): Promise<PiToolCallResult> {
    try {
      const { run } = await this.context(runId, executionId)
      if (run.runtimeStateRef) {
        if (!logicalCallId || !/^[\w.:-]{1,160}$/.test(logicalCallId))
          throw new ConflictException('可恢复工具调用缺少稳定调用标识')
        return await this.durableCall(run, executionId, tool, args, logicalCallId)
      }
      return await this.proxyCall(runId, executionId, tool, args)
    }
    catch (error) {
      // 工具自身返回 isError 属于业务结果，运行时的 tool_completed 已完整展示；
      // 这里只记录代理/平台侧异常：连接失败、超时、配置错误、越权拒绝等。
      await this.recordProxyFailure(runId, tool, error)
      throw error
    }
  }

  private async durableCall(run: PiRunEntity, executionId: string, tool: string, args: Record<string, unknown>, callId: string): Promise<PiToolCallResult> {
    const canonical = (value: unknown): unknown => Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
    const requestHash = digest({ tool, args })
    const version = digest(run.configSnapshot)
    const key = `${run.id}:${callId}`
    const [inserted] = await this.runs.query(`INSERT INTO platform.pi_tool_executions
      (run_id,logical_call_id,tool_name,tool_version,request_hash,status,owner_execution_id)
      VALUES ($1,$2,$3,$4,$5,'running',$6) ON CONFLICT (run_id,logical_call_id) DO NOTHING RETURNING id`, [run.id, callId, tool, version, requestHash, executionId])
    if (!inserted) {
      const [record] = await this.runs.query('SELECT * FROM platform.pi_tool_executions WHERE run_id=$1 AND logical_call_id=$2', [run.id, callId])
      if (!record || record.request_hash !== requestHash || record.tool_version !== version)
        throw new ConflictException('同一工具调用的参数或版本发生变化')
      if (record.status === 'completed')
        return JSON.parse(openPiArtifact(record.result_ref.sealed, env('PI_RUNTIME_TASK_SECRET', '')))
      const pending = this.pending.get(key)
      if (pending)
        return pending
      throw new ConflictException('RECOVERY_RECONCILIATION_REQUIRED: 原工具操作结果不明，需核对，禁止重复执行')
    }
    const operation = (async () => {
      try {
        const result = await this.proxyCall(run.id, executionId, tool, args)
        await this.runs.query(`UPDATE platform.pi_tool_executions SET status='completed',result_ref=$2,
          finished_at=now(),updated_at=now() WHERE id=$1`, [inserted.id, { sealed: sealPiArtifact(JSON.stringify(result), env('PI_RUNTIME_TASK_SECRET', '')) }])
        return result
      }
      catch (error) {
        await this.runs.query('UPDATE platform.pi_tool_executions SET status=\'unknown\',error=$2,updated_at=now() WHERE id=$1', [inserted.id, '工具结果未提交，需要核对原操作'])
        throw new ConflictException('RECOVERY_RECONCILIATION_REQUIRED: 工具操作结果未确认，禁止自动重试')
      }
      finally { this.pending.delete(key) }
    })()
    this.pending.set(key, operation)
    return operation
  }

  private async proxyCall(runId: string, executionId: string, tool: string, args: Record<string, unknown>): Promise<PiToolCallResult> {
    const { run, definition } = await this.context(runId, executionId)

    const mcpRefs = this.mcpRefs(definition.mcpServers)
    for (const ref of mcpRefs) {
      const plan = await this.mcp.resolveOne(run.tenantId, ref.server)
      if (plan.type === 'stdio')
        continue
      // Do not mint/send document credentials while looking for another server's
      // tool, or make unrelated MCP calls depend on the document signing secret.
      if (plan.code === DOC_MCP_SERVER_CODE && !tool.startsWith(piToolName('mcp', DOC_MCP_SERVER_CODE, '')))
        continue
      const client = this.createMcpClient(plan, run)
      try {
        await client.initialize()
        const remote = await client.listTools()
        const target = remote.find(item => piToolName('mcp', plan.code, item.name) === tool)
        if (!target)
          continue
        if (plan.allowedTools.length > 0 && !plan.allowedTools.includes(target.name))
          throw new BadRequestException(`工具 ${target.name} 不在允许列表中`)
        return await client.callTool(target.name, args)
      }
      finally {
        client.close()
      }
    }

    const extRefs = this.extRefs(definition.externalSystems)
    for (const ref of extRefs) {
      // 先按系统前缀快速过滤，避免为无关系统反复解析和建立 MCP 连接
      if (!tool.startsWith(piToolName('ext', ref.system, '')))
        continue

      // 整选 MCP：没有动作，运行期发现工具
      if (ref.all && ref.actions.length === 0) {
        const plan = await this.ext.resolveOne(run.tenantId, ref.system, [], true)
        const remote = await this.ext.discoverTools(plan)
        const target = remote.find(item => piToolName('ext', plan.code, item.name) === tool)
        if (!target)
          continue
        return await this.ext.callMcpTool(plan, target.name, args)
      }

      // 精确动作与 HTTP 整选（发布时已冻结动作）都只解析目标动作，
      // 避免同系统其它动作被停用后拖累本次调用。
      const target = ref.actions.find(item => piToolName('ext', ref.system, item) === tool)
      if (!target)
        continue
      const plan = await this.ext.resolveOne(run.tenantId, ref.system, [target])
      const action = plan.actions.find(item => item.code === target)
      if (!action)
        continue
      return await this.execute(plan, action.code, args)
    }

    throw new BadRequestException(`工具 ${tool} 未授权给当前任务`)
  }

  /** 整选 MCP 外部系统的工具发现；失败时补齐系统 code，便于定位。 */
  private async discoverExtEntries(plan: PiExtSystemPlan): Promise<PiToolManifestEntry[]> {
    try {
      const tools = await this.ext.discoverTools(plan, PiToolProxyService.MANIFEST_DISCOVERY_TIMEOUT_MS)
      return tools.map(tool => ({
        name: piToolName('ext', plan.code, tool.name),
        description: tool.description || tool.title || tool.name,
        inputSchema: tool.inputSchema ?? {},
        kind: 'ext',
        system: plan.code,
        target: tool.name,
      }))
    }
    catch (error) {
      throw new ConflictException(`MCP 型外部系统 ${plan.code} 工具发现失败：${(error as Error).message}`)
    }
  }

  private async execute(plan: PiExtSystemPlan, actionCode: string, args: Record<string, unknown>): Promise<PiToolCallResult> {
    const action = plan.actions.find(item => item.code === actionCode)
    if (!action)
      throw new ConflictException(`动作 ${actionCode} 不可用`)

    if (plan.callMode === 'mcp')
      return this.ext.callMcpTool(plan, action.mcpTool || action.code, args)

    const request = this.ext.buildRequest(plan, action, args)
    this.ext.assertEgress(request.url.toString(), plan.egressAllowlist)

    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(request.timeoutMs),
    })
    const text = await response.text()
    let payload: unknown = text
    try {
      payload = JSON.parse(text)
    }
    catch {
      payload = text.slice(0, 8000)
    }
    // 只截断给模型看的文本，structured 保留完整结果供排查
    const rendered = typeof payload === 'string' ? payload : JSON.stringify(payload)
    return {
      text: rendered.slice(0, 20000),
      structured: payload,
      isError: !response.ok,
    }
  }

  private createMcpClient(
    plan: { code?: string, config: Record<string, unknown>, type: string, egressAllowlist: string[] },
    run?: Pick<PiRunEntity, 'id' | 'executionId' | 'userId' | 'tenantId' | 'workflowName' | 'leaseExpiresAt'>,
  ): PiMcpClient {
    const url = typeof plan.config.url === 'string' ? plan.config.url : ''
    if (url === '')
      throw new ConflictException('未配置 MCP 地址 mcpEndpoint')
    this.mcp.assertEgress(url, plan.egressAllowlist)
    const headers = mcpHeaders(plan.config)
    if (plan.code === DOC_MCP_SERVER_CODE) {
      // Recheck at every call: registration may have changed since job setup.
      // Allowed hosts are the compose service name and loopback; port/path must
      // match this deployment, and userinfo/query/fragment are rejected.
      if (plan.type !== 'http' || plan.config.type !== 'http'
        || !isDocMcpEndpoint(url, Number(env('APP_PORT', '3000')), env('GLOBAL_PREFIX', 'api'))) {
        throw new ConflictException('doc-engine 必须指向受控的平台 HTTP 接口，请管理员修正配置')
      }
      // Header names are case-insensitive. Static configuration must never
      // override the trusted per-run context (nor provide one during discovery).
      for (const name of Object.keys(headers)) {
        if (name.toLowerCase() === DOC_MCP_CONTEXT_HEADER)
          delete headers[name]
      }
      if (run) {
        const now = Date.now()
        headers[DOC_MCP_CONTEXT_HEADER] = signDocMcpContext({
          runId: run.id,
          executionId: run.executionId,
          userId: run.userId,
          tenantId: run.tenantId,
          workflowName: run.workflowName,
          expiresAt: Math.min(now + DOC_MCP_CONTEXT_TTL_MS, run.leaseExpiresAt?.getTime() ?? now),
        }, env('PI_RUNTIME_TASK_SECRET', ''), now)
      }
    }
    // 代理到内置工具服务的总超时上限：须与 pi-tools 控制器 @Timeout(660_000)
    // 及运行时 worker.ts callTool(660s) 对齐，否则长视频转录会被提前掐断
    const timeout = typeof plan.config.timeoutMs === 'number' && plan.config.timeoutMs > 0
      ? Math.min(plan.config.timeoutMs, 660000)
      : 20000
    return new PiMcpClient(url, headers, timeout, plan.type === 'sse' ? 'sse' : 'http')
  }

  /**
   * 仅在代理自身出错时留痕：工具返回 isError 是业务结果，已由运行时的
   * tool_completed 事件展示，不再重复记录 tool_proxy。
   * 事件类型沿用 execution_error，前端按错误码/分类/堆栈统一渲染。
   */
  private async recordProxyFailure(runId: string, tool: string, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    const digest = createHash('sha256').update(`${runId}:${tool}:${message}`).digest('hex').slice(0, 16)
    try {
      await this.events.createQueryBuilder()
        .insert()
        .into(PiRunEventEntity)
        .values({
          runId,
          eventKey: `platform:tool-proxy-error:${runId}:${digest}`,
          type: 'execution_error',
          payload: redactPiAudit({
            code: 'TOOL_PROXY_ERROR',
            category: 'platform',
            phase: 'tool-proxy',
            tool,
            message,
            ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
          }),
        })
        .orIgnore()
        .execute()
    }
    catch (cause) {
      this.logger.warn(`pi tool proxy error event skipped: run=${runId}, tool=${tool}, reason=${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  private async context(runId: string, executionId: string) {
    const run = await this.runs.findOne({ where: { id: runId } })
    if (!run)
      throw new NotFoundException('运行记录不存在')
    if (run.status !== PiRunStatus.RUNNING || run.cancelRequestedAt || !run.leaseExpiresAt || run.leaseExpiresAt <= new Date())
      throw new ConflictException('任务已不在运行状态')
    if (run.executionId !== executionId)
      throw new ConflictException('执行身份不匹配')
    const workflow = await this.workflows.findOne({
      where: { name: run.workflowName, version: run.workflowVersion },
    })
    if (!workflow)
      throw new ConflictException('当前任务固定的工作流版本已不可用')
    return { run, definition: workflow.definition }
  }

  private mcpRefs(value: unknown): { server: string, tools: string[] }[] {
    if (!Array.isArray(value))
      return []
    return value.flatMap((item) => {
      if (!item || typeof item !== 'object')
        return []
      const record = item as Record<string, unknown>
      if (typeof record.server !== 'string')
        return []
      const tools = Array.isArray(record.tools)
        ? record.tools.filter((tool): tool is string => typeof tool === 'string')
        : []
      return [{ server: record.server, tools }]
    })
  }

  private extRefs(value: unknown): { system: string, actions: string[], all: boolean }[] {
    if (!Array.isArray(value))
      return []
    return value.flatMap((item) => {
      if (!item || typeof item !== 'object')
        return []
      const record = item as Record<string, unknown>
      if (typeof record.system !== 'string')
        return []
      const all = record.all === true
      const actions = Array.isArray(record.actions)
        ? record.actions.filter((action): action is string => typeof action === 'string')
        : []
      // 历史定义必须有动作；整选 MCP 允许动作为空，由运行期发现
      if (!all && actions.length === 0)
        return []
      return [{ system: record.system, actions, all }]
    })
  }
}
