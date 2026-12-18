import { Column, Entity, Index } from 'typeorm'
import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 技能文件的清单项。正文不放数据库，落在对象存储 `objectKey` 下，
 * 这样脚本、图片等二进制附件也能原样保存。
 */
export interface PiSkillFile {
  /** 相对技能根的路径 */
  path: string
  size: number
  objectKey: string
}

/**
 * 技能。不做版本：同名覆盖直接生效，content_hash 变化即为一次变更，
 * 变更事件写入审计，历史内容可凭 hash 取回。
 */
@Entity({ name: 'pi_skills', schema: 'platform' })
@Index('uq_pi_skill_code', ['tenantId', 'code'], { unique: true })
export class PiSkillEntity extends CommonEntity {
  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 80 })
  code: string

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  /** SKILL.md 正文 */
  @Column({ type: 'text' })
  content: string

  /** 附带文件（脚本等），路径相对于 skill 目录 */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  files: PiSkillFile[]

  @Column({ name: 'content_hash', type: 'varchar', length: 64 })
  contentHash: string

  /** 对象存储前缀：skills/{租户}/{code}。技能文件的权威副本在这里 */
  @Column({ name: 'object_prefix', type: 'varchar', length: 512, default: '' })
  objectPrefix: string

  /**
   * 技能脚本需要访问的域名，人工填写。
   * 非空表示该技能所在运行允许出网；空数组表示不出网。
   * 与 MCP 的 egressAllowlist 语义一致：只做「开不开」的开关与审计依据。
   */
  @Column({ name: 'egress_allowlist', type: 'text', array: true, default: () => `'{}'` })
  egressAllowlist: string[]

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: string

  @Column({ name: 'created_by', type: 'integer', nullable: true })
  createdBy: number | null

  @Column({ name: 'updated_by', type: 'integer', nullable: true })
  updatedBy: number | null
}
