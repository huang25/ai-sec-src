import { Column, Entity, Index } from 'typeorm'
import { CommonEntity } from '~/common/entity/common.entity'

/**
 * MCP 服务。
 *
 * 存储分工：
 * - `config` 是连接配置，前端直接编辑 JSON，凭据以明文写在 headers / env 里；
 * - `allowedTools` 是人工填写的允许工具名单，精确匹配，空数组表示不限制；
 * - `egressAllowlist` 是人工填写的出网名单，空数组表示不允许出网；
 * - 工具清单不入库，完全由 MCP 协议 tools/list 在运行时发现。
 */
@Entity({ name: 'pi_mcp_servers', schema: 'platform' })
@Index('uq_pi_mcp_code', ['tenantId', 'code'], { unique: true })
export class PiMcpServerEntity extends CommonEntity {
  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 80 })
  code: string

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  /** stdio / sse / http，由 config.type 派生，仅用于列表筛选与展示 */
  @Column({ type: 'varchar', length: 16, default: 'http' })
  type: string

  /** 连接配置：{ type, url, headers, command, args, env, cwd, timeoutMs } */
  @Column({ type: 'jsonb' })
  config: Record<string, unknown>

  /** 允许的工具名，精确匹配；空数组表示不限制 */
  @Column({ name: 'allowed_tools', type: 'text', array: true, default: () => `'{}'` })
  allowedTools: string[]

  /** 出网域名名单，人工填写；空数组表示不允许出网 */
  @Column({ name: 'egress_allowlist', type: 'text', array: true, default: () => `'{}'` })
  egressAllowlist: string[]

  /** 乐观锁：JSON 整体覆盖时的并发保护 */
  @Column({ name: 'config_version', type: 'integer', default: 0 })
  configVersion: number

  @Column({ name: 'config_hash', type: 'varchar', length: 64, default: '' })
  configHash: string

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: string

  @Column({ name: 'created_by', type: 'integer', nullable: true })
  createdBy: number | null

  @Column({ name: 'updated_by', type: 'integer', nullable: true })
  updatedBy: number | null
}
