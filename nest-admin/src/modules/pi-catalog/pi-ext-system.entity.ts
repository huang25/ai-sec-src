import { Column, Entity, Index } from 'typeorm'
import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 外部系统：有业务语义的资源（调用会改变对方业务状态）。
 *
 * - `config` 含 callMode / baseUrl / mcpEndpoint / mcpTransport / timeoutMs / allowedTools / headers / actions；
 * - 动作目录随 config 一起编辑，不再单独建表；
 * - 动作含 code / name / description / kind / method / path / params / headers / contentType / timeoutMs；
 * - mcp 模式可整选，运行期通过 tools/list 发现工具，不再依赖动作目录。
 */
@Entity({ name: 'pi_ext_systems', schema: 'platform' })
@Index('uq_pi_ext_code', ['tenantId', 'code'], { unique: true })
export class PiExtSystemEntity extends CommonEntity {
  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 80 })
  code: string

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  /** http_api / mcp，由 config.callMode 派生 */
  @Column({ name: 'call_mode', type: 'varchar', length: 16, default: 'http_api' })
  callMode: string

  /** { callMode, baseUrl, mcpEndpoint, headers, actions: [...] } */
  @Column({ type: 'jsonb' })
  config: Record<string, unknown>

  @Column({ name: 'egress_allowlist', type: 'text', array: true, default: () => `'{}'` })
  egressAllowlist: string[]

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
