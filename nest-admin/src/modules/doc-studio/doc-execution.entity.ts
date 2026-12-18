import type { DocMaterial } from './doc-document.entity'
import type { DocContent, DocValidationReport } from './engine/doc-engine.types'
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/** One immutable input snapshot and one independently retryable generation attempt. */
@Entity({ name: 'doc_executions' })
@Index('uq_doc_execution_request', ['createdBy', 'requestKey'], { unique: true })
@Index('uq_doc_execution_run', ['runId'], { unique: true })
export class DocExecutionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ name: 'document_id', type: 'integer' })
  documentId: number

  @Column({ name: 'template_version_id', type: 'uuid' })
  templateVersionId: string

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null

  @Column({ name: 'request_key', type: 'varchar', length: 120 })
  requestKey: string

  @Column({ name: 'request_hash', type: 'varchar', length: 64 })
  requestHash: string

  @Column({ name: 'input_hash', type: 'varchar', length: 64 })
  inputHash: string

  @Column({ type: 'jsonb', default: {} })
  input: { title: string, instruction: string, fields: Record<string, string> }

  @Column({ type: 'jsonb', default: [] })
  materials: DocMaterial[]

  @Column({ type: 'varchar', length: 32, default: 'queued' })
  status: string

  @Column({ type: 'varchar', length: 32, default: 'queued' })
  stage: string

  @Column({ type: 'jsonb', nullable: true })
  content: DocContent | null

  /** Cache descriptor contains only server-generated keys and bounded summaries. */
  @Column({ name: 'extraction_ref', type: 'jsonb', nullable: true })
  extractionRef: Record<string, unknown> | null

  @Column({ type: 'jsonb', nullable: true })
  validation: DocValidationReport | null

  @Column({ name: 'output_object_key', type: 'varchar', length: 1024, nullable: true })
  outputObjectKey: string | null

  @Column({ name: 'output_hash', type: 'varchar', length: 64, nullable: true })
  outputHash: string | null

  @Column({ name: 'output_size', type: 'integer', default: 0 })
  outputSize: number

  @Column({ name: 'content_hash', type: 'varchar', length: 64, nullable: true })
  contentHash: string | null

  @Column({ type: 'text', default: '' })
  error: string

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date
}
