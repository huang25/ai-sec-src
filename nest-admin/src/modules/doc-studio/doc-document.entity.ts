import type { DocValidationReport } from './engine/doc-engine.types'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * AI 文档生成任务。
 *
 * 复用既有 `public.doc_tasks` 表（2026-11-16 已建，含 28 条真实任务），
 * 既有列：name / template_id / template_snapshot / materials / notes /
 *         status / result / error_message / created_by。
 *
 * 本次新增列（已 ALTER 补齐，用于接入 PI 工作流）：
 * - `run_id`            关联 platform.pi_runs
 * - `fields`            用户填写的占位符取值
 * - `docx_object_key`   产出 docx 的 MinIO 对象键
 * - `docx_file_name` / `docx_size`  下载用文件名与大小
 * - `summary`           模型回填的结构化摘要
 */
@Entity({ name: 'doc_tasks' })
@Index('idx_doc_task_owner', ['createdBy', 'createdAt'])
export class DocDocumentEntity extends CommonEntity {
  /** 文档名称（原型「文档名称」列；库限 200 字符） */
  @Column({ type: 'varchar', length: 200 })
  name: string

  /** 模板 ID（doc_templates.id） */
  @Column({ name: 'template_id', type: 'integer', nullable: true })
  templateId: number | null

  /** 模板快照：生成时固化的名称/分类/版本/章节，模板后续变更不影响追溯 */
  @Column({ name: 'template_snapshot', type: 'jsonb', default: {} })
  templateSnapshot: Record<string, unknown>

  /** 素材清单：[{ name, size, objectKey }]（沿用既有结构） */
  @Column({ type: 'jsonb', default: [] })
  materials: DocMaterial[]

  /** 补充生成要求（原型「补充生成要求」） */
  @Column({ type: 'text', default: '' })
  notes: string

  /** 状态：running/queued/done/failed/needs/cancelled（既有表默认 running） */
  @Column({ type: 'varchar', length: 20, default: 'running' })
  status: string

  /** PI 运行结果快照 */
  @Column({ type: 'jsonb', nullable: true })
  result: Record<string, unknown> | null

  /** 失败原因（既有列名 error_message） */
  @Column({ name: 'error_message', type: 'text', default: '' })
  errorMessage: string

  /** 创建者用户 ID */
  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  /** 关联 platform.pi_runs.id（本次新增） */
  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null

  /** 素材登记后的 pi_resources.id 快照（本次新增） */
  @Column({ name: 'material_resource_ids', type: 'jsonb', default: [] })
  materialResourceIds: string[]

  /** 用户填写的占位符取值（本次新增） */
  @Column({ type: 'jsonb', default: {} })
  fields: Record<string, string>

  /** 产出 docx 的 MinIO 对象键（本次新增） */
  @Column({ name: 'docx_object_key', type: 'varchar', length: 1024, nullable: true })
  docxObjectKey: string | null

  /** 产出 docx 的下载文件名（本次新增） */
  @Column({ name: 'docx_file_name', type: 'varchar', length: 400, default: '' })
  docxFileName: string

  /** 产出 docx 字节数（本次新增） */
  @Column({ name: 'docx_size', type: 'integer', default: 0 })
  docxSize: number

  @Column({ name: 'template_version_id', type: 'uuid', nullable: true })
  templateVersionId: string | null

  @Column({ name: 'active_execution_id', type: 'uuid', nullable: true })
  activeExecutionId: string | null

  /** Actual server-side phase, never inferred from elapsed wall-clock time. */
  @Column({ type: 'varchar', length: 32, default: 'queued' })
  stage: string

  @Column({ type: 'jsonb', nullable: true })
  validation: DocValidationReport | null

  @Column({ name: 'output_hash', type: 'varchar', length: 64, nullable: true })
  outputHash: string | null

  /** 结构化摘要：outline / coverage / warnings / validation（本次新增） */
  @Column({ type: 'jsonb', nullable: true })
  summary: Record<string, unknown> | null
}

/** 素材条目（与既有 doc_tasks.materials 的 JSON 结构一致） */
export interface DocMaterial {
  /** 原始文件名 */
  name: string
  /** 字节数 */
  size: number
  /** MinIO 对象键 */
  objectKey: string
  /** Stable within one execution and used instead of model-supplied object keys. */
  id?: string
  hash?: string
  mediaType?: string
}
