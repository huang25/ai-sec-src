import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 药房药品资料元数据。文件本体在对象存储，删除只标记 deleted_at/deleted_by，
 * 物理清理由后台保留策略处理；查询统一过滤 deleted_at IS NULL。
 */
@Entity({ name: 'pharmacy_materials' })
@Index('uq_pharmacy_material_active', ['tenantId', 'drugId', 'name', 'sizeBytes'], {
  unique: true,
  where: '"deleted_at" IS NULL',
})
@Index('idx_pharmacy_material_list', ['tenantId', 'drugId', 'deletedAt'])
export class PharmacyMaterialEntity extends CommonEntity {
  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ name: 'drug_id', type: 'varchar', length: 80 })
  drugId: string

  /** 原始文件名，不做重命名（R-07） */
  @Column({ type: 'varchar', length: 400 })
  name: string

  @Column({ type: 'varchar', length: 16 })
  extension: string

  @Column({ name: 'mime_type', type: 'varchar', length: 120 })
  mimeType: string

  @Column({ name: 'size_bytes', type: 'integer' })
  sizeBytes: number

  /** 固定分类中文值，空字符串表示未分类 */
  @Column({ type: 'varchar', length: 40, default: '' })
  category: string

  @Column({ name: 'object_key', type: 'varchar', length: 1024 })
  objectKey: string

  @Column({ name: 'checksum_sha256', type: 'varchar', length: 64, nullable: true })
  checksumSha256: string | null

  @Column({ name: 'uploaded_by', type: 'integer' })
  uploadedBy: number

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null

  @Column({ name: 'deleted_by', type: 'integer', nullable: true })
  deletedBy: number | null
}
