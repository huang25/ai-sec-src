import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

export enum PiRunStatus {
  QUEUED = 'queued',
  RUNNING = 'running',
  INTERRUPTED = 'interrupted',
  RECOVERING = 'recovering',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

@Entity({ name: 'pi_runs', schema: 'platform' })
@Index('uq_pi_run_idempotency', ['tenantId', 'userId', 'idempotencyKey'], { unique: true })
@Index('idx_pi_run_owner', ['userId', 'createdAt'])
export class PiRunEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ name: 'user_id', type: 'integer' })
  userId: number

  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ name: 'workflow_name', type: 'varchar', length: 80 })
  workflowName: string

  @Column({ name: 'workflow_version', type: 'integer' })
  workflowVersion: number

  @Column({ type: 'text' })
  task: string

  @Column({ name: 'request_hash', type: 'varchar', length: 64 })
  requestHash: string

  @Column({ name: 'idempotency_key', type: 'varchar', length: 120 })
  idempotencyKey: string

  @Column({ type: 'varchar', length: 20, default: PiRunStatus.QUEUED })
  status: PiRunStatus

  @Column({ name: 'model_ref', type: 'varchar', length: 160 })
  modelRef: string

  @Column({ type: 'jsonb', nullable: true })
  result: Record<string, unknown> | null

  @Column({ type: 'text', nullable: true })
  error: string | null

  @Column({ name: 'authorization_snapshot', type: 'jsonb' })
  authorizationSnapshot: Record<string, unknown>

  /**
   * 提交时刻的能力配置快照：技能 content_hash、MCP/外部系统 config_hash 与凭据指纹。
   * 不做版本表的前提下，这是事后回答「这次任务用的哪份配置」的唯一依据。
   */
  @Column({ name: 'config_snapshot', type: 'jsonb', nullable: true })
  configSnapshot: Record<string, unknown> | null

  @Column({ name: 'dispatched_at', type: 'timestamptz', nullable: true })
  dispatchedAt: Date | null

  @Column({ name: 'cancel_requested_at', type: 'timestamptz', nullable: true })
  cancelRequestedAt: Date | null

  @Column({ name: 'execution_id', type: 'uuid', nullable: true })
  executionId: string | null

  @Column({ name: 'lease_expires_at', type: 'timestamptz', nullable: true })
  leaseExpiresAt: Date | null

  @Column({ name: 'runtime_state_ref', type: 'varchar', length: 512, nullable: true })
  runtimeStateRef: string | null

  @Column({ name: 'resume_count', type: 'integer', default: 0 })
  resumeCount: number

  @Column({ name: 'interrupted_at', type: 'timestamptz', nullable: true })
  interruptedAt: Date | null

  @Column({ name: 'interruption_code', type: 'varchar', length: 60, nullable: true })
  interruptionCode: string | null

  @Column({ name: 'execution_budget', type: 'jsonb', nullable: true })
  executionBudget: Record<string, unknown> | null

  @Column({ name: 'recovery_storage', type: 'jsonb', nullable: true })
  recoveryStorage: Record<string, unknown> | null

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date
}
