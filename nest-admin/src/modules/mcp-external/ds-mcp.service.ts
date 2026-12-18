import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { In, Repository } from 'typeorm'

import { DsCapabilityConfigEntity } from '~/modules/datasource/capability/ds-capability-config.entity'
import { DsCapabilityExecutor } from '~/modules/datasource/capability/ds-capability-executor.service'
import { DsRoleCapabilityEntity } from '~/modules/datasource/capability/ds-role-capability.entity'
import { peekSqlKind } from '~/modules/datasource/capability/ds-sql-rewrite'

import { McpToolDescriptor } from './mcp-external.tools'
import { DS_TOOL_PREFIX } from './mcp-permissions'

/**
 * 数据源能力（DS-*）对 MCP 端的服务：
 * - listTools：实时取「active 能力 ∩ 调用者授权」的清单（tools/list，无缓存）
 * - loadGranted：取调用者可访问能力编码集合（单次请求内复用）
 * - callTool：鉴权 + 交统一执行器执行
 *
 * 实时性：每次调用实时读库（resolve 本就每请求读库，同构），新建/停用/授权增删下次立即生效。
 */
@Injectable()
export class DsMcpService {
  constructor(
    @InjectRepository(DsCapabilityConfigEntity)
    private readonly capabilityRepo: Repository<DsCapabilityConfigEntity>,
    @InjectRepository(DsRoleCapabilityEntity)
    private readonly roleCapabilityRepo: Repository<DsRoleCapabilityEntity>,
    private readonly executor: DsCapabilityExecutor,
  ) {}

  /** 调用者可访问的能力编码集合（单次请求内只查一次，供 tools/list 与 tools/call 复用） */
  async loadGrantedCapabilities(roleIds: number[]): Promise<Set<string>> {
    if (!roleIds.length)
      return new Set()
    const rows = await this.roleCapabilityRepo.find({
      select: { capabilityCode: true },
      where: { roleId: In(roleIds) },
    })
    return new Set(rows.map(r => r.capabilityCode))
  }

  /**
   * 组装 DS 工具清单：active 能力 ∩ 授权；写能力（首关键字 INSERT/UPDATE，v13 决策 #7）
   *  自动加注 description 前缀与 annotations 翻转（readOnlyHint:false / destructiveHint:true / idempotentHint:false），
   *  注解翻转只在 tools/list 声明层，实际拦截仍在执行器链路（readonly 数据源遇写 SQL 依旧拒绝）
   */
  async listTools(roleIds: number[]): Promise<McpToolDescriptor[]> {
    const granted = await this.loadGrantedCapabilities(roleIds)
    if (granted.size === 0)
      return []
    const configs = await this.capabilityRepo.find({
      where: { status: 'active' },
      select: {
        id: true,
        capabilityCode: true,
        name: true,
        description: true,
        inputSchema: true,
        datasourceId: true,
        sqlText: true,
      },
    })
    const tools: McpToolDescriptor[] = []
    for (const cfg of configs) {
      if (!granted.has(cfg.capabilityCode))
        continue
      const isWrite = peekSqlKind(cfg.sqlText ?? '') === 'write'
      const description = isWrite
        ? `（写入型能力：执行将修改目标库数据，仅返回受影响行数）${cfg.description || cfg.name}`
        : (cfg.description || cfg.name)
      tools.push({
        name: DS_TOOL_PREFIX + cfg.capabilityCode,
        title: cfg.name,
        description,
        inputSchema: cfg.inputSchema ?? { type: 'object', properties: {}, additionalProperties: false },
        annotations: {
          readOnlyHint: !isWrite,
          destructiveHint: isWrite,
          idempotentHint: !isWrite,
          openWorldHint: false,
        },
      })
    }
    return tools
  }

  /** 执行：调用者需已授权，交给统一执行器 */
  async callTool(capabilityCode: string, roleIds: number[], args: Record<string, unknown>) {
    const granted = await this.loadGrantedCapabilities(roleIds)
    if (!granted.has(capabilityCode))
      return false
    return await this.executor.execute(capabilityCode, args)
  }
}
