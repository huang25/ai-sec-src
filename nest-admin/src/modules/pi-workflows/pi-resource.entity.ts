import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm'

@Entity({ name: 'pi_resources', schema: 'platform' })
export class PiResourceEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 32, default: 'netdisk' })
  kind: string

  @Column({ name: 'user_id', type: 'integer' })
  userId: number

  @Column({ name: 'object_key', type: 'varchar', length: 1024 })
  objectKey: string

  @Column({ type: 'varchar', length: 100 })
  hash: string

  @Column({ type: 'integer' })
  size: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date
}
