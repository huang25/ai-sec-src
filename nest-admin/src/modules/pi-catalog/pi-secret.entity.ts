import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 凭据。密文只在此表落库，任何主表只持 credential_id。
 * 列表接口永远只回 fingerprint，不提供解密出口。
 */
@Entity({ name: 'pi_secrets', schema: 'platform' })
@Index('uq_pi_secret_code', ['tenantId', 'code'], { unique: true })
export class PiSecretEntity extends CommonEntity {
  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 80 })
  code: string

  @Column({ type: 'varchar', length: 120 })
  name: string

  /** bearer（单一令牌）/ header（自定义头键值）/ basic（用户名口令） */
  @Column({ type: 'varchar', length: 20, default: 'bearer' })
  kind: string

  /** base64(iv | authTag | ciphertext)，AES-256-GCM */
  @Column({ type: 'text' })
  cipher: string

  @Column({ type: 'varchar', length: 32 })
  fingerprint: string

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: string

  @Column({ name: 'created_by', type: 'integer', nullable: true })
  createdBy: number | null

  @Column({ name: 'updated_by', type: 'integer', nullable: true })
  updatedBy: number | null
}
