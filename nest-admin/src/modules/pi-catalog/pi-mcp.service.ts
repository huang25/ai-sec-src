import type { McpToolDescriptor } from './pi-mcp-client'
import type { CreatePiMcpServerDto, UpdatePiMcpServerDto } from './pi-mcp.dto'
import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { mcpHeaders, PiMcpClient } from './pi-mcp-client'
import { PiMcpServerEntity } from './pi-mcp.entity'

export interface PiMcpPlan {
  code: string
  type: string
  config: Record<string, unknown>
  allowedTools: string[]
  egressAllowlist: string[]
  configHash: string
}

export interface PiMcpToolEntry {
  server: string
  type: string
  tool: string
  title?: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}

/**
 * MCP 服务注册表。
 *
 * - 配置整段存 JSON，前端直接编辑，凭据明文；
 * - 工具清单不入库，每次运行时通过 tools/list 发现；
 * - `allowedTools` 精确匹配，空数组表示不限制；
 * - `egressAllowlist` 空数组表示不允许出网，http/sse 与 stdio 都适用。
 */
@Injectable()
export class PiMcpService {
  /** tool-manifest 阶段单个 server 的握手 + tools/list 上限：运行启动前是串行关键路径 */
  private static readonly MANIFEST_DISCOVERY_TIMEOUT_MS = 8000

  constructor(
    @InjectRepository(PiMcpServerEntity) private readonly servers: Repository<PiMcpServerEntity>,
  ) {}

  async list(tenantId: string) {
    // 平台能力目录全局共享：所有租户可见全部 MCP 服务（写入仍归属发布者租户）。
    const items = await this.servers.find({ order: { id: 'DESC' } })
    return items.map(item => this.view(item))
  }

  async paginate(tenantId: string, page: number, pageSize: number, keyword?: string) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000
      || !Number.isSafeInteger(pageSize) || pageSize < 1) {
      throw new BadRequestException('分页参数不合法')
    }
    const size = Math.min(pageSize, 100)
    // 平台能力目录全局共享：所有租户可见全部 MCP 服务（写入仍归属发布者租户）。
    const query = this.servers.createQueryBuilder('server')
    const search = keyword?.trim() ?? ''
    if (search !== '')
      query.andWhere('(server.code ILIKE :keyword OR server.name ILIKE :keyword OR server.description ILIKE :keyword)', { keyword: `%${search}%` })
    const [items, totalItems] = await query
      .orderBy('server.id', 'DESC')
      .skip((page - 1) * size)
      .take(size)
      .getManyAndCount()
    return { items: items.map(item => this.view(item)), totalItems, page, pageSize: size }
  }

  async detail(id: number, tenantId: string) {
    return this.view(await this.require(id, tenantId))
  }

  async create(dto: CreatePiMcpServerDto, tenantId: string, userId: number) {
    // 平台能力目录全局共享：code 全局唯一，跨租户重名直接拒绝。
    const exists = await this.servers.findOne({ where: { code: dto.code } })
    if (exists)
      throw new ConflictException(`MCP 服务标识已存在：${dto.code}`)

    const { type, config } = this.normalizeConfig(dto.config)
    const allowedTools = this.normalizeList(dto.allowedTools)
    const egressAllowlist = this.normalizeList(dto.egressAllowlist)

    const entity = await this.servers.save(this.servers.create({
      tenantId,
      code: dto.code,
      name: dto.name,
      description: dto.description ?? '',
      type,
      config,
      allowedTools,
      egressAllowlist,
      configVersion: 0,
      configHash: this.configHash(config, allowedTools, egressAllowlist),
      status: 'active',
      createdBy: userId,
      updatedBy: userId,
    }))
    return this.view(entity)
  }

  async update(id: number, dto: UpdatePiMcpServerDto, tenantId: string, userId: number) {
    const entity = await this.require(id, tenantId)
    if (dto.configVersion !== undefined && dto.configVersion !== entity.configVersion)
      throw new ConflictException('配置已被他人修改，请重新加载后再保存')

    if (dto.name !== undefined)
      entity.name = dto.name
    if (dto.description !== undefined)
      entity.description = dto.description
    if (dto.status !== undefined)
      entity.status = dto.status
    if (dto.allowedTools !== undefined)
      entity.allowedTools = this.normalizeList(dto.allowedTools)
    if (dto.egressAllowlist !== undefined)
      entity.egressAllowlist = this.normalizeList(dto.egressAllowlist)
    if (dto.config !== undefined) {
      const { type, config } = this.normalizeConfig(dto.config)
      entity.type = type
      entity.config = config
    }

    entity.configVersion = entity.configVersion + 1
    entity.configHash = this.configHash(entity.config, entity.allowedTools, entity.egressAllowlist)
    entity.updatedBy = userId
    return this.view(await this.servers.save(entity))
  }

  async remove(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    const references = await this.workflowReferences(entity.code, tenantId)
    if (references.length > 0)
      throw new ConflictException(`MCP 服务已被工作流引用，无法删除：${references.join('、')}`)
    await this.servers.remove(entity)
  }

  /**
   * 探测：连一次 MCP 服务并拉取工具清单，结果不落库。
   * 用于前端挑选 allowedTools，也用于保存前的手工校验。
   */
  async probe(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    const tools = await this.listRemoteTools(entity)
    return {
      type: entity.config.type,
      tools: tools.map(tool => ({
        name: tool.name,
        title: tool.title ?? '',
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    }
  }

  /** 按草稿配置探测，不依赖已保存记录，用于编辑页保存前预览。 */
  async probeDraft(config: Record<string, unknown>) {
    const { type, config: normalized } = this.normalizeConfig(config)
    if (type === 'stdio')
      throw new ConflictException('stdio 型 MCP 由运行时可执行，控制面无法直连探测')
    const client = this.createClient({ type, config: normalized })
    try {
      await client.initialize()
      const tools = await client.listTools()
      return {
        type,
        tools: tools.map(tool => ({
          name: tool.name,
          title: tool.title ?? '',
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      }
    }
    finally {
      client.close()
    }
  }

  /** 执行计划解析：只返回连接参数，不含派生状态。 */
  async resolveForPlan(tenantId: string, codes: readonly string[]): Promise<PiMcpPlan[]> {
    const plans: PiMcpPlan[] = []
    for (const code of codes) {
      // 平台能力目录全局共享：MCP 服务器按 code 唯一，不再按提交者租户过滤。
      const server = await this.servers.findOne({ where: { code } })
      if (!server)
        throw new ConflictException(`MCP 服务不存在：${code}`)
      if (server.status !== 'active')
        throw new ConflictException(`MCP 服务已停用：${code}`)
      // 统一约定：SQL seed 落库时 config_hash 留空，首次解析执行计划时按
      // (config, allowedTools, egressAllowlist) 计算并回写，run 的 config_snapshot
      // 使用回写后的指纹。经管理接口创建/修改的记录一定带合法指纹，因此这里
      // 只兜底 SQL seed 产生的空值，不会改写用户管理的配置。
      if (!/^[a-f0-9]{64}$/i.test(server.configHash || '')) {
        server.configHash = this.configHash(server.config ?? {}, server.allowedTools ?? [], server.egressAllowlist ?? [])
        await this.servers.update({ id: server.id }, { configHash: server.configHash })
      }
      plans.push({
        code: server.code,
        type: server.type,
        config: server.config,
        allowedTools: server.allowedTools ?? [],
        egressAllowlist: server.egressAllowlist ?? [],
        configHash: server.configHash,
      })
    }
    return plans
  }

  async resolveOne(tenantId: string, code: string): Promise<PiMcpPlan> {
    const [plan] = await this.resolveForPlan(tenantId, [code])
    if (!plan)
      throw new ConflictException(`MCP 服务不可用：${code}`)
    return plan
  }

  /**
   * 工具清单：实时 tools/list 后按 allowedTools 过滤。
   * stdio 型没有 URL，交给运行时本地执行；http/sse 由控制面代理。
   */
  async toolManifest(tenantId: string, codes: readonly string[]): Promise<PiMcpToolEntry[]> {
    const pending: Promise<PiMcpToolEntry[]>[] = []
    for (const code of codes) {
      // 平台能力目录全局共享：MCP 服务器按 code 唯一，不再按提交者租户过滤。
      const server = await this.servers.findOne({ where: { code, status: 'active' } })
      if (!server)
        continue
      // stdio 型的工具只能在运行容器里发现，控制面不 list：
      // 连接参数随 tool-manifest 下发，运行时自己起进程自己拉。
      if (server.type === 'stdio')
        continue

      // 出网名单为空时不让工具进入模型视野，避免「看得到但调不动」
      const url = typeof server.config.url === 'string' ? server.config.url : ''
      if (url === '')
        throw new ConflictException(`MCP 服务 ${code} 未配置服务地址 url`)
      this.assertEgress(url, server.egressAllowlist ?? [])

      // 各 server 并行发现：串行时任何一个慢 server 都会把整个清单拖过请求超时
      pending.push(this.discoverEntries(server))
    }
    return (await Promise.all(pending)).flat()
  }

  /**
   * 单个 server 的工具发现。
   *
   * 单次握手 + tools/list 有独立的超时上限（`MANIFEST_DISCOVERY_TIMEOUT_MS`），
   * 不跟着 config.timeoutMs 走：manifest 是运行启动前的串行关键路径，
   * 一个不可达的 server 不能把整次运行卡到请求超时。
   */
  private async discoverEntries(server: PiMcpServerEntity): Promise<PiMcpToolEntry[]> {
    let tools: McpToolDescriptor[]
    try {
      tools = await this.listRemoteTools(server, PiMcpService.MANIFEST_DISCOVERY_TIMEOUT_MS)
    }
    catch (error) {
      throw new ConflictException(`MCP 服务 ${server.code} 工具发现失败：${(error as Error).message}`)
    }
    const allowed = server.allowedTools ?? []
    return tools
      .filter(tool => allowed.length === 0 || allowed.includes(tool.name))
      .map(tool => ({
        server: server.code,
        type: server.type,
        tool: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
      }))
  }

  /** 出网校验：名单为空即不允许出网；非空时按后缀匹配。 */
  assertEgress(url: string, allowlist: readonly string[]): void {
    let host: string
    try {
      host = new URL(url).hostname.toLowerCase()
    }
    catch {
      throw new BadRequestException('服务地址不是合法 URL')
    }
    if (allowlist.length === 0)
      throw new BadRequestException('出网名单为空，该 MCP 不允许出网')
    if (!allowlist.some(item => host === item.toLowerCase() || host.endsWith(`.${item.toLowerCase()}`)))
      throw new BadRequestException(`目标主机 ${host} 不在出网名单内`)
  }

  private async listRemoteTools(server: PiMcpServerEntity, timeoutCapMs?: number): Promise<McpToolDescriptor[]> {
    if (server.type === 'stdio')
      throw new ConflictException('stdio 型 MCP 由运行时可执行，控制面无法直连探测')
    const client = this.createClient(server, timeoutCapMs)
    try {
      await client.initialize()
      return await client.listTools()
    }
    finally {
      client.close()
    }
  }

  private createClient(server: Pick<PiMcpServerEntity, 'type' | 'config'>, timeoutCapMs?: number): PiMcpClient {
    const config = server.config ?? {}
    const url = typeof config.url === 'string' ? config.url : ''
    if (url === '')
      throw new ConflictException('未配置 MCP 服务地址 url')
    const configured = typeof config.timeoutMs === 'number' && config.timeoutMs > 0 ? Math.min(config.timeoutMs, 120000) : 20000
    const timeout = timeoutCapMs === undefined ? configured : Math.min(configured, timeoutCapMs)
    return new PiMcpClient(url, mcpHeaders(config), timeout, server.type === 'sse' ? 'sse' : 'http')
  }

  private normalizeConfig(input: Record<string, unknown>): { type: string, config: Record<string, unknown> } {
    const config = { ...input }
    // 工具清单一律不入库，避免与运行时发现的真实结果冲突
    delete config.tools

    const type = typeof config.type === 'string' ? config.type : ''
    if (!['stdio', 'sse', 'http'].includes(type))
      throw new BadRequestException('连接类型 type 必须是 stdio、sse 或 http')

    if (type === 'stdio') {
      if (typeof config.command !== 'string' || config.command.trim() === '')
        throw new BadRequestException('stdio 连接必须提供启动命令 command')
      if (config.args !== undefined && (!Array.isArray(config.args) || config.args.some(arg => typeof arg !== 'string')))
        throw new BadRequestException('命令参数 args 必须是字符串数组')
      if (config.env !== undefined && (typeof config.env !== 'object' || config.env === null || Array.isArray(config.env)))
        throw new BadRequestException('进程环境变量 env 必须是对象')
    }
    else {
      if (typeof config.url !== 'string' || !/^https?:\/\//.test(config.url))
        throw new BadRequestException('http/sse 连接必须提供服务地址 url（http 或 https）')
      if (config.headers !== undefined && (typeof config.headers !== 'object' || config.headers === null || Array.isArray(config.headers)))
        throw new BadRequestException('请求头 headers 必须是对象')
    }

    return { type, config }
  }

  private normalizeList(input?: string[]): string[] {
    if (!Array.isArray(input))
      return []
    return [...new Set(input.map(item => String(item).trim()).filter(item => item !== ''))]
  }

  private configHash(config: Record<string, unknown>, allowedTools: string[], egressAllowlist: string[]): string {
    return createHash('sha256').update(JSON.stringify({
      config,
      allowedTools: [...allowedTools].sort(),
      egressAllowlist: [...egressAllowlist].sort(),
    })).digest('hex')
  }

  private async require(id: number, tenantId: string) {
    // 平台能力目录全局共享：详情/编辑目标可跨租户定位。
    const entity = await this.servers.findOne({ where: { id } })
    if (!entity)
      throw new NotFoundException('MCP 服务不存在')
    return entity
  }

  private async workflowReferences(code: string, tenantId: string): Promise<string[]> {
    // 删除保护按全局引用检查：任一租户的工作流引用了该服务都拒绝删除。
    const rows = await this.servers.manager.query(
      `SELECT DISTINCT name FROM platform.pi_workflows
       WHERE definition -> 'mcpServers' @> jsonb_build_array(jsonb_build_object('server', $1::text))`,
      [code],
    )
    return (rows as { name: string }[]).map(row => row.name)
  }

  private view(entity: PiMcpServerEntity) {
    return {
      id: entity.id,
      code: entity.code,
      name: entity.name,
      description: entity.description,
      type: entity.type,
      config: entity.config,
      allowedTools: entity.allowedTools ?? [],
      egressAllowlist: entity.egressAllowlist ?? [],
      configVersion: entity.configVersion,
      configHash: entity.configHash,
      status: entity.status,
      updatedAt: entity.updatedAt,
    }
  }
}
