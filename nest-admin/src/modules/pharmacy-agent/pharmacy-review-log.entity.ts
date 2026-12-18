import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * 审核流转日志：记录每个审核节点的操作（通过/驳回/暂存）。
 * drug_id / tenant_id 对齐 pharmacy_drugs 复合主键口径。
 */
@Entity({ name: 'pharmacy_review_logs' })
@Index('idx_pharmacy_review_logs_drug', ['tenantId', 'drugId'])
export class PharmacyReviewLogEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  /** 关联 pharmacy_drugs.id（varchar 快照主键） */
  @Column({ name: 'drug_id', type: 'varchar', length: 80 })
  drugId: string

  @Column({ type: 'varchar', length: 20, comment: '审核节点角色编码：goods/quality/it；stored 为入库终态' })
  node: string

  /** pass/reject/save */
  @Column({ type: 'varchar', length: 10 })
  action: string

  @Column({ name: 'operator_id', type: 'integer', comment: '操作人用户 ID' })
  operatorId: number

  @Column({ type: 'text', nullable: true, comment: '审核意见' })
  comment: string | null

  @Column({ name: 'field_snapshot', type: 'jsonb', nullable: true, comment: '操作时的字段快照' })
  fieldSnapshot: Record<string, unknown> | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date
}
