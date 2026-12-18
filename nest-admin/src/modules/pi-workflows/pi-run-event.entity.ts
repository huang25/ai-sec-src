import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity({ name: 'pi_run_events', schema: 'platform' })
@Index('uq_pi_run_event_key', ['runId', 'eventKey'], { unique: true })
@Index('idx_pi_run_event_cursor', ['runId', 'id'])
export class PiRunEventEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ name: 'run_id', type: 'uuid' })
  runId: string

  @Column({ name: 'event_key', type: 'varchar', length: 160 })
  eventKey: string

  @Column({ type: 'varchar', length: 60 })
  type: string

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date
}
