import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CompleteEntity } from '~/common/entity/common.entity'

/**
 * 查询配置表（能力）：统一执行器的查询能力定义。
 * 对应 deploy/sql/datasource-schema.sql v7 的 sys_ds_capability_config。
 *
 * - capability_code：全局唯一，工具名 DS-<code> 来源（建议 ^[a-z][a-z0-9_]{1,63}$）
 * - input_schema：MCP 工具入参 JSON Schema（type=object / properties 每项带 description / required / additionalProperties=false），原样透传为 tools/list 的 inputSchema；
 *   properties 的 key 即 SQL 中的 :name 参数，无需新增字段保存入参
 * - output_columns：输出列白名单（jsonb 字符串数组），模型投影；列元数据随能力持久化
 * - mask_columns：敏感列打码配置（jsonb 字符串数组），命中列在返回内容中脱敏
 * - sql_text：单条只读 SELECT，命名参数 :name 占位，执行时绑定
 */
@Entity({ name: 'sys_ds_capability_config' })
export class DsCapabilityConfigEntity extends CompleteEntity {
  @Column({ name: 'datasource_id', type: 'int', comment: '所属数据源，FK → sys_datasource.id' })
  @ApiProperty({ description: '所属数据源 ID' })
  datasourceId: number

  @Index('uq_sys_ds_capability_config_code', { unique: true })
  @Column({ name: 'capability_code', type: 'varchar', length: 64, comment: '能力编码，全局唯一，工具名 DS-<code> 来源' })
  @ApiProperty({ description: '能力编码，全局唯一' })
  capabilityCode: string

  @Column({ type: 'varchar', length: 128, comment: '查询配置名称 → 工具 title' })
  @ApiProperty({ description: '查询配置名称' })
  name: string

  @Column({ type: 'varchar', length: 1024, nullable: true, comment: '能力描述 → 工具 description（讲清用途/参数/返回含义）' })
  @ApiProperty({ description: '能力描述（给模型看）' })
  description: string

  @Column({ name: 'input_schema', type: 'jsonb', nullable: true, comment: 'MCP 工具入参 JSON Schema（properties 每项带 description，additionalProperties=false），原样透传为 tools/list 的 inputSchema' })
  @ApiProperty({ description: 'MCP 工具入参 JSON Schema（原样透传为 tools/list 的 inputSchema）' })
  inputSchema: Record<string, unknown>

  @Column({ name: 'output_columns', type: 'jsonb', nullable: true, comment: '输出列白名单（字符串数组），模型投影' })
  @ApiProperty({ description: '输出列白名单（字符串数组）' })
  outputColumns: string[]

  @Column({ name: 'mask_columns', type: 'jsonb', nullable: true, comment: '敏感列打码配置（字符串数组），返回内容对命中列脱敏' })
  @ApiProperty({ description: '敏感列打码配置（字符串数组）' })
  maskColumns: string[]

  @ApiProperty({ description: '查询 SQL（配置接口需回显供编辑；MCP 工具清单/执行结果均不暴露 SQL 原文）' })
  @Column({ name: 'sql_text', type: 'text', nullable: true, comment: '查询 SQL（单条只读 SELECT，命名参数 :name 占位）' })
  sqlText: string

  @Column({ type: 'varchar', length: 16, default: 'active', comment: '状态：active / disabled，仅 active 暴露给 /mcp' })
  @ApiProperty({ description: '状态：active / disabled', default: 'active' })
  status: string

  @Column({ type: 'varchar', length: 512, nullable: true, comment: '备注（内部说明，不对外）' })
  @ApiProperty({ description: '备注' })
  remark: string
}
