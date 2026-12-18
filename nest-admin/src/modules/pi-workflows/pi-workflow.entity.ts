import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity({ name: 'pi_workflows', schema: 'platform' })
@Index('uq_pi_workflow_version', ['tenantId', 'name', 'version'], { unique: true })
export class PiWorkflowEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 80 })
  name: string

  @Column({ type: 'integer' })
  version: number

  @Column({ type: 'varchar', length: 240 })
  description: string

  @Column({ type: 'jsonb' })
  definition: Record<string, unknown>

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date
}
