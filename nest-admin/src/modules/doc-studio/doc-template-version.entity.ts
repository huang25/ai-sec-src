import type { CompiledDocTemplate, DocValidationReport } from './engine/doc-engine.types'
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/** An immutable, self-contained contract bound to the exact source DOCX bytes. */
@Entity({ name: 'doc_template_versions' })
@Index('uq_doc_template_version', ['templateId', 'version'], { unique: true })
export class DocTemplateVersionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ name: 'template_id', type: 'integer' })
  templateId: number

  @Column({ type: 'integer' })
  version: number

  @Column({ name: 'source_object_key', type: 'varchar', length: 1024 })
  sourceObjectKey: string

  @Column({ name: 'source_hash', type: 'varchar', length: 64 })
  sourceHash: string

  @Column({ name: 'engine_version', type: 'varchar', length: 80 })
  engineVersion: string

  @Column({ type: 'jsonb' })
  contract: CompiledDocTemplate

  @Column({ type: 'jsonb' })
  validation: DocValidationReport

  @Column({ name: 'preview_object_key', type: 'varchar', length: 1024, nullable: true })
  previewObjectKey: string | null

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date
}
