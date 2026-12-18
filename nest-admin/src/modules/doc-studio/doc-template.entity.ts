import type { DocValidationReport } from './engine/doc-engine.types'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 文档模板（模板中心）。
 *
 * 复用既有 `public.doc_templates` 表（2026-11-16 已建，含真实模板数据），
 * 列名与长度严格对齐库中定义，避免 DB_SYNCHRONIZE 反复尝试改结构。
 *
 * 既有列语义：
 * - `enabled`   启用开关（原型「已启用/已停用」）
 * - `fileName`  原始文件名（历史列，驼峰）
 * - `version`   版本号，编辑模板时 +1
 * - `addr_map` / `addr_params`  历史地址映射列，当前链路不写，保留以兼容
 * - `object_key` 原件在 MinIO 的对象键
 *
 * 本次新增列（已通过 ALTER 补齐）：`file_name` / `file_size` / `hash` /
 * `placeholders` / `write_types` / `status`，用途见各自注释。
 */
@Entity({ name: 'doc_templates' })
@Index('idx_doc_template_owner', ['createdBy'])
export class DocTemplateEntity extends CommonEntity {
  /** 模板名称（库限 50 字符，与原型 maxlength=50 一致） */
  @Column({ type: 'varchar', length: 50 })
  name: string

  /** 所属分类（对应 doc_categories.name） */
  @Column({ type: 'varchar', length: 24 })
  category: string

  /** 用途说明（库限 200 字符，与原型 maxlength=200 一致） */
  @Column({ type: 'varchar', length: 200, default: '' })
  description: string

  /** 章节结构（模板预览示意） */
  @Column({ type: 'jsonb', default: [] })
  headings: string[]

  /** 是否启用：原型「已启用 / 已停用」 */
  @Column({ type: 'boolean', default: true })
  enabled: boolean

  /** 版本号：编辑模板时 +1，任务快照记录当时的版本 */
  @Column({ type: 'integer', default: 1 })
  version: number

  /** 原始文件名（历史列，驼峰命名，保留兼容） */
  @Column({ type: 'varchar', length: 200, default: '' })
  fileName: string

  /** MinIO 对象键：netdisk/doc-studio/templates/{userId}/{uuid}.docx */
  @Column({ name: 'object_key', type: 'varchar', length: 255, default: '' })
  objectKey: string

  /** 创建者用户 ID */
  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  /** 历史地址映射列（当前链路不写，保留以兼容既有数据） */
  @Column({ name: 'addr_map', type: 'jsonb', default: {} })
  addrMap: Record<string, unknown>

  /** 历史地址参数列（当前链路不写，保留以兼容既有数据） */
  @Column({ name: 'addr_params', type: 'jsonb', default: [] })
  addrParams: unknown[]

  /** 原始文件名（新列，与 fileName 同步写入，便于按 snake_case 查询） */
  @Column({ name: 'file_name', type: 'varchar', length: 400, default: '' })
  fileNameDetail: string

  /** 原件字节数 */
  @Column({ name: 'file_size', type: 'integer', default: 0 })
  fileSize: number

  /** 原件 sha256，保证生成时与登记时一致 */
  @Column({ type: 'varchar', length: 64, default: '' })
  hash: string

  /** 解析出的占位符清单 */
  @Column({ type: 'jsonb', default: [] })
  placeholders: DocPlaceholder[]

  /** 占位符来源类型统计 */
  @Column({ name: 'write_types', type: 'jsonb', default: {} })
  writeTypes: Record<string, number>

  /** A source upload is not usable until compilation and trial validation pass. */
  @Column({ name: 'compile_status', type: 'varchar', length: 20, default: 'uncompiled' })
  compileStatus: 'uncompiled' | 'compiling' | 'ready' | 'failed'

  @Column({ name: 'compiled_version_id', type: 'uuid', nullable: true })
  compiledVersionId: string | null

  @Column({ name: 'compile_report', type: 'jsonb', nullable: true })
  compileReport: DocValidationReport | null

  /** enabled / disabled（与 enabled 布尔列保持同步） */
  @Column({ type: 'varchar', length: 20, default: 'enabled' })
  status: string
}

/** 单个占位符 */
export interface DocPlaceholder {
  /** 占位符键（模板中的 {{键}} 或表格标题） */
  key: string
  /** 展示名 */
  label: string
  /**
   * 写入类型：
   * text      —— 单元格/段落内文本替换（含 cell_append / cell_para_after / part_replace 的语义）
   * table_row —— 表格动态行
   * section   —— 空正文章节（标题下无内容，需撰写正文，对应 skill para_after）
   * tick      —— 模板固定勾选项（□/☑），内容只决定是否勾选
   */
  kind: 'text' | 'table_row' | 'section' | 'tick'
  policy?: 'required' | 'optional' | 'manual'
  columns?: { key: string, label: string, colIndex: number, required?: boolean }[]
  /** 是否必填 */
  required: boolean
  /** 填写提示 */
  hint: string
  /** 示例值（取自模板原文） */
  sample: string
  /** section 类型专用：标题段落原文（skill para_after 的 anchor） */
  anchor?: string | null
}
