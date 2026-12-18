import type { CreatePiExtSystemDto, UpdatePiExtSystemDto } from './pi-ext-system.dto'
import type { McpToolDescriptor } from './pi-mcp-client'
import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { PiExtSystemEntity } from './pi-ext-system.entity'
import { mcpHeaders, PiMcpClient } from './pi-mcp-client'

export type PiExtParamLocation = 'path' | 'query' | 'body'
export type PiExtParamType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'
export type PiExtMcpTransport = 'http' | 'sse'

/** 动作参数：决定取哪个入参、放到请求的哪一段，同时用于生成模型可见的 JSON Schema */
export interface PiExtActionParam {
  name: string
  in: PiExtParamLocation
  type: PiExtParamType
  required: boolean
  description: string
}

export const PI_EXT_PARAM_TYPES: readonly PiExtParamType[] = ['string', 'number', 'integer', 'boolean', 'object', 'array']

export interface PiExtActionPlan {
  code: string
  name: string
  /** 下发给模型的动作说明，留空时退化为 system/action */
  description: string
  kind: 'read' | 'write'
  method: string
  path: string
  mcpTool: string
  params: PiExtActionParam[]
  /** 动作级静态请求头，覆盖系统级同名头 */
  headers: Record<string, string>
  /** 请求体编码，仅对带 body 的方法生效 */
  contentType: 'json' | 'form'
  timeoutMs: number
}

export interface PiExtSystemPlan {
  code: string
  callMode: string
  baseUrl: string
  mcpEndpoint: string
  mcpTransport: PiExtMcpTransport
  mcpTimeoutMs: number
  headers: Record<string, string>
  allowedTools: string[]
  egressAllowlist: string[]
  actions: PiExtActionPlan[]
  /** mcp 整选：动作目录为空，运行期通过 tools/list 发现工具 */
  dynamic: boolean
  configHash: string
}

/**
 * 外部系统注册表。
 *
 * 配置与动作目录整段存在 `config` 里，前端直接编辑 JSON；凭据明文写在 headers。
 * 动作执行前必须命中目录，出网必须命中 `egressAllowlist`（空数组即禁止出网）。
 */
@Injectable()
export class PiExtSystemService {
  constructor(
    @InjectRepository(PiExtSystemEntity) private readonly systems: Repository<PiExtSystemEntity>,
  ) {}

  async list(tenantId: string) {
    // 平台能力目录全局共享：所有租户可见全部外部系统（写入仍归属发布者租户）。
    const items = await this.systems.find({ order: { id: 'DESC' } })
    return items.map(item => this.view(item))
  }

  async paginate(tenantId: string, page: number, pageSize: number, keyword?: string) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000
      || !Number.isSafeInteger(pageSize) || pageSize < 1) {
      throw new BadRequestException('分页参数不合法')
    }
    const size = Math.min(pageSize, 100)
    // 平台能力目录全局共享：所有租户可见全部外部系统（写入仍归属发布者租户）。
    const query = this.systems.createQueryBuilder('system')
    const search = keyword?.trim() ?? ''
    if (search !== '')
      query.andWhere('(system.code ILIKE :keyword OR system.name ILIKE :keyword OR system.description ILIKE :keyword)', { keyword: `%${search}%` })
    const [items, totalItems] = await query
      .orderBy('system.id', 'DESC')
      .skip((page - 1) * size)
      .take(size)
      .getManyAndCount()
    return { items: items.map(item => this.view(item)), totalItems, page, pageSize: size }
  }

  async detail(id: number, tenantId: string) {
    return this.view(await this.require(id, tenantId))
  }

  async create(dto: CreatePiExtSystemDto, tenantId: string, userId: number) {
    // 平台能力目录全局共享：code 全局唯一，跨租户重名直接拒绝。
    const exists = await this.systems.findOne({ where: { code: dto.code } })
    if (exists)
      throw new ConflictException(`外部系统标识已存在：${dto.code}`)

    const { callMode, config } = this.normalizeConfig(dto.config)
    const egressAllowlist = this.normalizeList(dto.egressAllowlist)

    const entity = await this.systems.save(this.systems.create({
      tenantId,
      code: dto.code,
      name: dto.name,
      description: dto.description ?? '',
      callMode,
      config,
      egressAllowlist,
      configVersion: 0,
      configHash: this.configHash(config, egressAllowlist),
      status: 'active',
      createdBy: userId,
      updatedBy: userId,
    }))
    return this.view(entity)
  }

  async update(id: number, dto: UpdatePiExtSystemDto, tenantId: string, userId: number) {
    const entity = await this.require(id, tenantId)
    if (dto.configVersion !== undefined && dto.configVersion !== entity.configVersion)
      throw new ConflictException('配置已被他人修改，请重新加载后再保存')

    if (dto.name !== undefined)
      entity.name = dto.name
    if (dto.description !== undefined)
      entity.description = dto.description
    if (dto.status !== undefined)
      entity.status = dto.status
    if (dto.egressAllowlist !== undefined)
      entity.egressAllowlist = this.normalizeList(dto.egressAllowlist)
    if (dto.config !== undefined) {
      const { callMode, config } = this.normalizeConfig(dto.config)
      entity.callMode = callMode
      entity.config = config
    }

    entity.configVersion = entity.configVersion + 1
    entity.configHash = this.configHash(entity.config, entity.egressAllowlist)
    entity.updatedBy = userId
    return this.view(await this.systems.save(entity))
  }

  async remove(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    const references = await this.workflowReferences(entity.code, tenantId)
    if (references.length > 0)
      throw new ConflictException(`外部系统已被工作流引用，无法删除：${references.join('、')}`)
    await this.systems.remove(entity)
  }

  /** 探测：mcp 模式拉一次工具列表，作为动作目录的候选；结果不落库。 */
  async probe(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    if (entity.callMode !== 'mcp')
      throw new ConflictException('只有 mcp 模式的外部系统支持探测动作')

    const config = entity.config ?? {}
    const tools = await this.listConfigTools(config, entity.egressAllowlist ?? [])
    return {
      mcpTransport: this.mcpTransportOf(config),
      actions: tools.map(tool => ({
        code: tool.name,
        name: tool.title || tool.description.slice(0, 120) || tool.name,
        kind: 'read',
        mcpTool: tool.name,
        inputSchema: tool.inputSchema,
      })),
    }
  }

  async testConnection(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    const config = entity.config ?? {}
    if (entity.callMode === 'mcp') {
      const tools = await this.listConfigTools(config, entity.egressAllowlist ?? [])
      return {
        ok: true,
        callMode: entity.callMode,
        mcpTransport: this.mcpTransportOf(config),
        toolCount: tools.length,
      }
    }

    const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl : ''
    if (baseUrl === '')
      throw new ConflictException('外部系统未配置服务地址 baseUrl')
    this.assertEgress(baseUrl, entity.egressAllowlist ?? [])
    const response = await fetch(baseUrl, {
      method: 'GET',
      headers: mcpHeaders(config),
      signal: AbortSignal.timeout(10000),
    })
    return { ok: response.ok, callMode: entity.callMode, status: response.status }
  }

  /**
   * 执行计划解析：引用必须存在且启用。
   *
   * - `all=true` + `http_api`：展开目录内全部启用动作；若调用方已带动作，则视为冻结清单；
   * - `all=true` + `mcp`：动作必须为空，运行期动态发现工具；
   * - `all` 缺省：按显式动作逐个校验，保持历史行为。
   */
  async resolveForPlan(
    tenantId: string,
    refs: readonly { system: string, actions?: readonly string[], all?: boolean }[],
  ): Promise<PiExtSystemPlan[]> {
    const plans: PiExtSystemPlan[] = []
    for (const ref of refs) {
      // 平台能力目录全局共享：外部系统按 code 唯一，不再按提交者租户过滤。
      const system = await this.systems.findOne({ where: { code: ref.system } })
      if (!system)
        throw new ConflictException(`外部系统不存在：${ref.system}`)
      if (system.status !== 'active')
        throw new ConflictException(`外部系统已停用：${ref.system}`)

      const config = system.config ?? {}
      const catalog = this.actionsOf(config)
      const requested = [...(ref.actions ?? [])]
      const isMcp = system.callMode === 'mcp'
      const dynamic = ref.all === true && isMcp
      if (dynamic && requested.length > 0)
        throw new ConflictException(`MCP 型外部系统 ${ref.system} 只能整选，不能同时勾选具体动作`)
      if (!dynamic && ref.all === true && !isMcp && requested.length === 0)
        requested.push(...catalog.filter(action => action.enabled !== false).map(action => action.code))
      if (!dynamic && requested.length === 0)
        throw new ConflictException(`外部系统 ${ref.system} 至少需要选择一个动作`)

      const byCode = new Map(catalog.map(action => [action.code, action]))
      const actions: PiExtActionPlan[] = []
      for (const code of requested) {
        const action = byCode.get(code)
        if (!action)
          throw new ConflictException(`外部系统 ${ref.system} 中不存在动作 ${code}`)
        if (action.enabled === false)
          throw new ConflictException(`外部系统 ${ref.system} 的动作 ${code} 已停用`)
        actions.push({
          code: action.code,
          name: action.name,
          description: action.description,
          kind: action.kind,
          method: action.method,
          path: action.path,
          mcpTool: action.mcpTool || action.code,
          params: action.params,
          headers: action.headers,
          contentType: action.contentType,
          timeoutMs: action.timeoutMs,
        })
      }

      const mcpEndpoint = typeof config.mcpEndpoint === 'string' ? config.mcpEndpoint : ''
      if (dynamic) {
        if (mcpEndpoint === '')
          throw new ConflictException(`外部系统 ${ref.system} 未配置 MCP 地址 mcpEndpoint`)
        // 出网名单为空时提前失败，避免发布通过、运行期才暴露
        this.assertEgress(mcpEndpoint, system.egressAllowlist ?? [])
      }

      plans.push({
        code: system.code,
        callMode: system.callMode,
        baseUrl: typeof config.baseUrl === 'string' ? config.baseUrl : '',
        mcpEndpoint,
        mcpTransport: this.mcpTransportOf(config),
        mcpTimeoutMs: this.mcpTimeoutOf(config),
        headers: mcpHeaders(config),
        allowedTools: this.allowedToolsOf(config),
        egressAllowlist: system.egressAllowlist ?? [],
        actions,
        dynamic,
        configHash: system.configHash,
      })
    }
    return plans
  }

  async resolveOne(
    tenantId: string,
    code: string,
    actionCodes: readonly string[] = [],
    all = false,
  ): Promise<PiExtSystemPlan> {
    const [plan] = await this.resolveForPlan(tenantId, [{ system: code, actions: actionCodes, all }])
    if (!plan)
      throw new ConflictException(`外部系统不可用：${code}`)
    return plan
  }

  /**
   * 动态 MCP 工具发现：整选 MCP 型外部系统时由控制面代理拉取工具清单。
   * `timeoutCapMs` 用于 manifest 这类启动关键路径，避免单个系统拖死整次运行。
   */
  async discoverTools(
    plan: Pick<PiExtSystemPlan, 'code' | 'mcpEndpoint' | 'mcpTransport' | 'mcpTimeoutMs' | 'headers' | 'allowedTools' | 'egressAllowlist'>,
    timeoutCapMs?: number,
  ): Promise<McpToolDescriptor[]> {
    if (plan.mcpEndpoint === '')
      throw new ConflictException(`外部系统 ${plan.code} 未配置 MCP 地址 mcpEndpoint`)
    this.assertEgress(plan.mcpEndpoint, plan.egressAllowlist)
    const timeout = timeoutCapMs === undefined ? plan.mcpTimeoutMs : Math.min(plan.mcpTimeoutMs, timeoutCapMs)
    const client = new PiMcpClient(plan.mcpEndpoint, plan.headers, timeout, plan.mcpTransport)
    try {
      await client.initialize()
      const tools = await client.listTools()
      return plan.allowedTools.length === 0
        ? tools
        : tools.filter(tool => plan.allowedTools.includes(tool.name))
    }
    finally {
      client.close()
    }
  }

  /** 按计划调用一次 MCP 工具；整选 MCP 与历史动作模式共用。 */
  async callMcpTool(
    plan: PiExtSystemPlan,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<{ text: string, structured: unknown, isError: boolean }> {
    if (plan.mcpEndpoint === '')
      throw new ConflictException(`外部系统 ${plan.code} 未配置 MCP 地址 mcpEndpoint`)
    this.assertEgress(plan.mcpEndpoint, plan.egressAllowlist)
    const client = new PiMcpClient(plan.mcpEndpoint, plan.headers, plan.mcpTimeoutMs, plan.mcpTransport)
    try {
      await client.initialize()
      return await client.callTool(tool, args)
    }
    finally {
      client.close()
    }
  }

  /** 代理执行前的出网校验：名单为空即不允许出网。 */
  assertEgress(url: string, allowlist: readonly string[]): void {
    let host: string
    try {
      host = new URL(url).hostname.toLowerCase()
    }
    catch {
      throw new BadRequestException('服务地址不是合法 URL')
    }
    if (allowlist.length === 0)
      throw new BadRequestException('出网名单为空，该外部系统不允许出网')
    if (!allowlist.some(item => host === item.toLowerCase() || host.endsWith(`.${item.toLowerCase()}`)))
      throw new BadRequestException(`目标主机 ${host} 不在出网名单内`)
  }

  /** 由系统计划与动作拼出目标地址；baseUrl 由管理员配置，模型无法覆盖。 */
  resolveActionUrl(system: PiExtSystemPlan, action: PiExtActionPlan): string {
    if (!system.baseUrl)
      throw new BadRequestException('外部系统未配置服务地址 baseUrl')
    const path = action.path.startsWith('/') ? action.path : `/${action.path}`
    return `${system.baseUrl.replace(/\/+$/, '')}${path}`
  }

  /** 模型可见的参数 schema；没有声明参数时返回空对象，由运行时退化为任意参数 */
  actionSchema(action: PiExtActionPlan): Record<string, unknown> {
    if (action.params.length === 0)
      return {}
    const properties: Record<string, Record<string, unknown>> = {}
    const required: string[] = []
    for (const param of action.params) {
      properties[param.name] = {
        type: param.type,
        ...(param.description === '' ? {} : { description: param.description }),
      }
      if (param.required)
        required.push(param.name)
    }
    return {
      type: 'object',
      properties,
      ...(required.length === 0 ? {} : { required }),
      additionalProperties: false,
    }
  }

  /**
   * 组装一次外部系统调用。
   *
   * 声明了 params 的动作按 path/query/body 精确取参；未声明的旧动作沿用历史隐式规则
   * （GET/DELETE/HEAD/OPTIONS 全部拼 query，其余整体作为 JSON body）。
   */
  buildRequest(
    plan: PiExtSystemPlan,
    action: PiExtActionPlan,
    args: Record<string, unknown>,
  ): { url: URL, method: string, headers: Record<string, string>, body?: string, timeoutMs: number } {
    const method = action.method.toUpperCase()
    const readOnly = method === 'GET' || method === 'DELETE' || method === 'HEAD' || method === 'OPTIONS'
    const declared = action.params.length > 0
    let path = action.path
    const query = new URLSearchParams()
    const body: Record<string, unknown> = {}

    if (declared) {
      for (const param of action.params) {
        const value = args[param.name]
        if (value === undefined || value === null || value === '') {
          if (param.required)
            throw new BadRequestException(`缺少参数 ${param.name}`)
          continue
        }
        if (param.in === 'path')
          path = path.replaceAll(`{${param.name}}`, encodeURIComponent(String(value)))
        else if (param.in === 'query')
          query.set(param.name, this.paramText(value))
        else
          body[param.name] = value
      }
    }
    else {
      for (const [key, value] of Object.entries(args)) {
        if (value === undefined || value === null)
          continue
        if (readOnly)
          query.set(key, this.paramText(value))
        else
          body[key] = value
      }
    }

    const unresolved = path.match(/\{[^}]+\}/)
    if (unresolved)
      throw new BadRequestException(`请求路径缺少参数：${unresolved[0]}`)
    if (readOnly && Object.keys(body).length > 0)
      throw new BadRequestException(`${method} 不支持请求体参数`)

    const url = new URL(this.resolveActionUrl(plan, { ...action, path }))
    for (const [key, value] of query)
      url.searchParams.set(key, value)

    const headers: Record<string, string> = { accept: 'application/json', ...plan.headers, ...action.headers }
    let payload: string | undefined
    if (Object.keys(body).length > 0) {
      if (action.contentType === 'form') {
        const form = new URLSearchParams()
        for (const [key, value] of Object.entries(body))
          form.set(key, this.paramText(value))
        payload = form.toString()
        headers['content-type'] = 'application/x-www-form-urlencoded'
      }
      else {
        payload = JSON.stringify(body)
        headers['content-type'] = 'application/json'
      }
    }
    else if (!declared && !readOnly) {
      // 旧动作没有参数定义：POST 等仍发空 JSON，保持原有行为
      payload = '{}'
      headers['content-type'] = 'application/json'
    }

    return { url, method, headers, body: payload, timeoutMs: action.timeoutMs }
  }

  private paramText(value: unknown): string {
    return typeof value === 'string' ? value : JSON.stringify(value)
  }

  private actionsOf(config: Record<string, unknown>): (PiExtActionPlan & { enabled: boolean })[] {
    const actions = config.actions
    if (!Array.isArray(actions))
      return []
    return actions
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
      .filter(item => typeof item.code === 'string' && item.code !== '')
      .map(item => ({
        code: item.code as string,
        name: typeof item.name === 'string' ? item.name : item.code as string,
        description: typeof item.description === 'string' ? item.description.slice(0, 500) : '',
        kind: item.kind === 'write' ? 'write' as const : 'read' as const,
        method: typeof item.method === 'string' ? item.method.toUpperCase() : 'GET',
        path: typeof item.path === 'string' ? item.path : '',
        mcpTool: typeof item.mcpTool === 'string' ? item.mcpTool : '',
        params: this.paramsOf(item.params),
        headers: this.headersOf(item.headers),
        contentType: item.contentType === 'form' ? 'form' as const : 'json' as const,
        timeoutMs: this.timeoutOf(item.timeoutMs),
        enabled: item.enabled !== false,
      }))
  }

  /** 参数表归一化：非法名字/位置/类型直接丢弃，path 参数强制必填 */
  private paramsOf(input: unknown): PiExtActionParam[] {
    if (!Array.isArray(input))
      return []
    const seen = new Set<string>()
    const params: PiExtActionParam[] = []
    for (const item of input) {
      if (params.length >= 30)
        break
      if (!item || typeof item !== 'object' || Array.isArray(item))
        continue
      const record = item as Record<string, unknown>
      const name = typeof record.name === 'string' ? record.name.trim() : ''
      if (!/^[a-z_]\w{0,63}$/i.test(name) || seen.has(name))
        continue
      seen.add(name)
      const location: PiExtParamLocation = record.in === 'path' || record.in === 'body' ? record.in : 'query'
      const type = typeof record.type === 'string' && PI_EXT_PARAM_TYPES.includes(record.type as PiExtParamType)
        ? record.type as PiExtParamType
        : 'string'
      params.push({
        name,
        in: location,
        type,
        required: location === 'path' || record.required === true,
        description: typeof record.description === 'string' ? record.description.slice(0, 200) : '',
      })
    }
    return params
  }

  /** 动作级请求头：只收字符串值，禁止覆盖 Host / Content-Length */
  private headersOf(input: unknown): Record<string, string> {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return {}
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      const name = key.trim()
      const lowered = name.toLowerCase()
      if (name === '' || typeof value !== 'string')
        continue
      if (lowered === 'host' || lowered === 'content-length')
        continue
      headers[name] = value
    }
    return headers
  }

  private timeoutOf(input: unknown): number {
    if (typeof input !== 'number' || !Number.isFinite(input))
      return 30000
    return Math.min(Math.max(Math.round(input), 1000), 55000)
  }

  private mcpTransportOf(config: Record<string, unknown>): PiExtMcpTransport {
    return config.mcpTransport === 'sse' ? 'sse' : 'http'
  }

  private mcpTimeoutOf(config: Record<string, unknown>): number {
    if (typeof config.timeoutMs !== 'number' || !Number.isFinite(config.timeoutMs))
      return 20000
    return Math.min(Math.max(Math.round(config.timeoutMs), 1000), 120000)
  }

  private allowedToolsOf(config: Record<string, unknown>): string[] {
    const value = config.allowedTools
    if (!Array.isArray(value))
      return []
    const seen = new Set<string>()
    const tools: string[] = []
    for (const item of value) {
      if (tools.length >= 200)
        break
      const name = typeof item === 'string' ? item.trim() : ''
      if (name === '' || seen.has(name))
        continue
      seen.add(name)
      tools.push(name)
    }
    return tools
  }

  /** 按配置拉一次工具列表；probe / testConnection 复用。 */
  private async listConfigTools(
    config: Record<string, unknown>,
    egressAllowlist: readonly string[],
  ): Promise<McpToolDescriptor[]> {
    const url = typeof config.mcpEndpoint === 'string' ? config.mcpEndpoint : ''
    if (url === '')
      throw new ConflictException('未配置 MCP 地址 mcpEndpoint')
    this.assertEgress(url, egressAllowlist)
    const client = new PiMcpClient(url, mcpHeaders(config), this.mcpTimeoutOf(config), this.mcpTransportOf(config))
    try {
      await client.initialize()
      return await client.listTools()
    }
    finally {
      client.close()
    }
  }

  private normalizeConfig(input: Record<string, unknown>): { callMode: string, config: Record<string, unknown> } {
    const config = { ...input }
    const callMode = typeof config.callMode === 'string' ? config.callMode : ''
    if (!['http_api', 'mcp'].includes(callMode))
      throw new BadRequestException('调用方式 callMode 必须是 http_api 或 mcp')

    if (callMode === 'http_api') {
      if (typeof config.baseUrl !== 'string' || !/^https?:\/\//.test(config.baseUrl))
        throw new BadRequestException('HTTP API 模式必须提供服务地址 baseUrl（http 或 https）')
    }
    else {
      if (typeof config.mcpEndpoint !== 'string' || !/^https?:\/\//.test(config.mcpEndpoint))
        throw new BadRequestException('MCP 模式必须提供 MCP 地址 mcpEndpoint（http 或 https）')
      if (config.mcpTransport !== undefined && config.mcpTransport !== 'http' && config.mcpTransport !== 'sse')
        throw new BadRequestException('传输方式 mcpTransport 必须是 http 或 sse')
      config.mcpTransport = this.mcpTransportOf(config)
      if (config.timeoutMs !== undefined && (typeof config.timeoutMs !== 'number' || !Number.isFinite(config.timeoutMs)))
        throw new BadRequestException('超时 timeoutMs 必须是数字')
      config.timeoutMs = this.mcpTimeoutOf(config)
      if (config.allowedTools !== undefined && (!Array.isArray(config.allowedTools) || config.allowedTools.some(item => typeof item !== 'string')))
        throw new BadRequestException('允许工具 allowedTools 必须是字符串数组')
      config.allowedTools = this.allowedToolsOf(config)
    }

    if (!Array.isArray(config.actions))
      config.actions = []
    else
      this.assertActionParams(config.actions)

    return { callMode, config }
  }

  /**
   * 保存时校验动作参数：非法名字/位置/类型直接报错，不静默丢弃；
   * GET/DELETE/HEAD/OPTIONS 不允许声明 body 参数，避免运行时才发现调不通。
   */
  private assertActionParams(actions: unknown[]): void {
    const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
    const readOnlyMethods = new Set(['GET', 'DELETE', 'HEAD', 'OPTIONS'])
    for (const item of actions) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        continue
      const record = item as Record<string, unknown>
      const code = String(record.code ?? '')
      const actionLabel = code === '' ? '未命名动作' : `动作 ${code}`
      const method = typeof record.method === 'string' ? record.method.toUpperCase() : 'GET'
      if (!allowedMethods.has(method))
        throw new BadRequestException(`${actionLabel} 使用了不支持的请求方法 ${method}`)
      if (!Array.isArray(record.params))
        continue
      const seen = new Set<string>()
      for (const [index, param] of record.params.entries()) {
        if (!param || typeof param !== 'object' || Array.isArray(param))
          throw new BadRequestException(`${actionLabel} 的第 ${index + 1} 个参数格式不合法`)
        const raw = param as Record<string, unknown>
        const name = typeof raw.name === 'string' ? raw.name.trim() : ''
        // 未填写的空行直接忽略，不因为它挡住保存
        if (name === '')
          continue
        if (!/^[a-z_]\w{0,63}$/i.test(name))
          throw new BadRequestException(`${actionLabel} 的第 ${index + 1} 个参数名不合法：${name}`)
        if (seen.has(name))
          throw new BadRequestException(`${actionLabel} 的第 ${index + 1} 个参数名重复：${name}`)
        seen.add(name)
        if (raw.in !== undefined && raw.in !== 'path' && raw.in !== 'query' && raw.in !== 'body')
          throw new BadRequestException(`${actionLabel} 的参数 ${name} 位置不合法`)
        if (raw.type !== undefined && !PI_EXT_PARAM_TYPES.includes(raw.type as PiExtParamType))
          throw new BadRequestException(`${actionLabel} 的参数 ${name} 类型不合法`)
        if (readOnlyMethods.has(method) && raw.in === 'body')
          throw new BadRequestException(`${actionLabel} 使用 ${method}，不能声明 body 参数`)
      }
    }
  }

  private normalizeList(input?: string[]): string[] {
    if (!Array.isArray(input))
      return []
    return [...new Set(input.map(item => String(item).trim()).filter(item => item !== ''))]
  }

  private configHash(config: Record<string, unknown>, egressAllowlist: string[]): string {
    return createHash('sha256').update(JSON.stringify({
      config,
      egressAllowlist: [...egressAllowlist].sort(),
    })).digest('hex')
  }

  private async require(id: number, tenantId: string) {
    // 平台能力目录全局共享：详情/编辑目标可跨租户定位。
    const entity = await this.systems.findOne({ where: { id } })
    if (!entity)
      throw new NotFoundException('外部系统不存在')
    return entity
  }

  private async workflowReferences(code: string, tenantId: string): Promise<string[]> {
    // 删除保护按全局引用检查：任一租户的工作流引用了该系统都拒绝删除。
    const rows = await this.systems.manager.query(
      `SELECT DISTINCT name FROM platform.pi_workflows
       WHERE definition -> 'externalSystems' @> jsonb_build_array(jsonb_build_object('system', $1::text))`,
      [code],
    )
    return (rows as { name: string }[]).map(row => row.name)
  }

  private view(entity: PiExtSystemEntity) {
    return {
      id: entity.id,
      code: entity.code,
      name: entity.name,
      description: entity.description,
      callMode: entity.callMode,
      config: entity.config,
      egressAllowlist: entity.egressAllowlist ?? [],
      configVersion: entity.configVersion,
      configHash: entity.configHash,
      status: entity.status,
      updatedAt: entity.updatedAt,
    }
  }
}
