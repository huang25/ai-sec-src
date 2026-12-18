import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 对外模型目录（详设 3.4-2 / 决策 2 / v5 多渠道共享）
 *
 * 目录权威在平台；一个模型（displayName 全局唯一）可由多个渠道共同提供
 * （channel_ids 数组），删除某渠道仅解除关联，不再连带删除模型条目——
 * 仅当没有任何渠道提供该模型时才移除条目。
 * 计价按模型名全局（写回 new-api billing_expr，与渠道无关）。
 */
@Entity({ name: 'gw_models' })
@Index('idx_gw_models_channel', ['channelIds'])
export class GwModelEntity extends CommonEntity {
  /** 对外名称，平台内唯一 */
  @ApiProperty({ description: '对外模型名称（平台唯一）' })
  @Index({ unique: true })
  @Column({ name: 'display_name' })
  displayName: string

  /** 提供该模型的渠道 id 列表（多对多；删除渠道仅解除关联） */
  @ApiProperty({ description: '提供该模型的渠道 id 列表' })
  @Column({ type: 'jsonb', name: 'channel_ids', default: [] })
  channelIds: number[]

  /** 渠道 id → 该渠道内上游实际模型名（model_mapping 解析后） */
  @ApiProperty({ description: '各渠道的上游模型名映射（渠道id → 上游名）', required: false })
  @Column({ type: 'jsonb', name: 'upstream_map', nullable: true })
  upstreamMap: Record<string, string>

  @ApiProperty({ description: '厂商', required: false })
  @Column({ nullable: true })
  vendor: string

  @ApiProperty({ description: '能力说明 JSON', required: false })
  @Column({ type: 'jsonb', default: '{}' })
  capabilities: Record<string, any>

  @ApiProperty({ description: '模型描述', required: false })
  @Column({ nullable: true, type: 'text' })
  description: string

  @ApiProperty({ description: '上下文窗口', required: false })
  @Column({ name: 'context_window', nullable: true, type: 'int' })
  contextWindow: number

  /**
   * 计价配置快照（Node 侧配置并同步 new-api）
   * { input_yuan, output_yuan, mode, expr, synced_at }
   */
  @ApiProperty({ description: '计价快照（Node 配置并同步 new-api）', required: false })
  @Column({ type: 'jsonb', nullable: true })
  price: Record<string, any>

  /** draft|enabled|disabled|blocked（应用层校验） */
  @ApiProperty({ description: '状态：draft|enabled|disabled|blocked' })
  @Column({ default: 'draft' })
  status: 'draft' | 'enabled' | 'disabled' | 'blocked'

  @ApiProperty({ description: '创建人（平台用户 id）' })
  @Column({ type: 'int', name: 'created_by' })
  createdBy: number
}