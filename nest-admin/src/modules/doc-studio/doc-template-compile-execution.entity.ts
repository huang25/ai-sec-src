import type { DocFieldOverride, DocValidationReport } from './engine/doc-engine.types'
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/** One PI workflow invocation which is bound to one user-owned template compilation request. */
@Entity({ name: 'doc_template_compile_executions' })
@Index('uq_doc_template_compile_run', ['runId'], { unique: true })
@Index('idx_doc_template_compile_owner', ['createdBy', 'createdAt'])
export class DocTemplateCompileExecutionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ name: 'template_id', type: 'integer' })
  templateId: number

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  @Column({ name: 'is_admin', type: 'boolean', default: false })
  isAdmin: boolean

  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null

  @Column({ name: 'source_object_key', type: 'varchar', length: 1024 })
  sourceObjectKey: string

  @Column({ name: 'source_hash', type: 'varchar', length: 64 })
  sourceHash: string

  @Column({ type: 'jsonb', default: [] })
  overrides: DocFieldOverride[]

  @Column({ type: 'varchar', length: 32, default: 'queued' })
  status: 'queued' | 'running' | 'done' | 'failed'

  @Column({ name: 'template_version_id', type: 'uuid', nullable: true })
  templateVersionId: string | null

  @Column({ type: 'jsonb', nullable: true })
  validation: DocValidationReport | null

  /** 确定性解析快照（AI 审阅的候选契约）。 */
  @Column({ type: 'jsonb', nullable: true })
  analysis: Record<string, unknown> | null

  /** AI 审阅输入与拒绝项，用于追溯；不影响写入地址。 */
  @Column({ type: 'jsonb', nullable: true })
  review: Record<string, unknown> | null

  @Column({ type: 'text', default: '' })
  error: string

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date
}
