import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 测评规则（内置 + 自定义）。
 *
 * 内置规则（record/observation/summary）通过迁移脚本写入本表，用 code 标识 + is_builtin 标记；
 * 自定义规则由管理员在线创建。内置规则不可编辑/删除。
 */
@Entity({ name: 'teaching_rules' })
@Index('idx_teaching_rule_creator', ['createdBy', 'createdAt'])
export class TeachingRuleEntity extends CommonEntity {
  /** 规则名称 */
  @Column({ type: 'varchar', length: 100 })
  name: string

  /** 内置规则英文标识（record/observation/summary），自定义规则为空 */
  @Column({ type: 'varchar', length: 40, nullable: true })
  code: string | null

  /** 系统格式 system / 自定义文本 text */
  @Column({ type: 'varchar', length: 20 })
  mode: string

  /** 系统模式：维度+指标+分值结构 JSONB */
  @Column({ type: 'jsonb', nullable: true })
  dimensions: Array<{
    name: string
    indicators: Array<{ name: string, score: number }>
  }> | null

  /** 自定义文本模式：规则文本 */
  @Column({ type: 'text', nullable: true })
  text: string | null

  /** 是否内置规则（内置不可编辑/删除） */
  @Column({ name: 'is_builtin', type: 'boolean', default: false })
  isBuiltin: boolean

  /** 规则状态：draft 草稿（未完成，不可被新任务选择）/ published 已发布（默认，可被新任务选择） */
  @Column({ name: 'status', type: 'varchar', length: 20, default: 'published' })
  status: 'draft' | 'published'

  /** 创建者用户 ID（内置规则为 0 = 系统） */
  @Column({ name: 'created_by', type: 'integer', default: 0 })
  createdBy: number
}
