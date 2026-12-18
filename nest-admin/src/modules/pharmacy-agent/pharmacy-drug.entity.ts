import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm'

/**
 * 药品快照：资料管理页进入时由前端同步，仅用于服务端校验药品归属与状态。
 * 药品主数据仍在药品列表（当前为前端本地数据），本表不参与列表筛选与排序。
 *
 * 首营审核扩展列（file_size/file_key/pages/node/ocr_draft_key/ocr_error/review_hints）：
 * 导入 PDF 建档时由 DrugService 写入，文件本体在对象存储。
 * 字段明细拆到 pharmacy_drug_fields 行存储，审核流转记录在 pharmacy_review_logs。
 */
@Entity({ name: 'pharmacy_drugs' })
@Index('idx_pharmacy_drugs_status_node', ['tenantId', 'status', 'node'])
export class PharmacyDrugEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  id: string

  @PrimaryColumn({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  @Column({ type: 'varchar', length: 300 })
  name: string

  /** 与药品列表口径一致，仅「已识别」允许维护资料 */
  @Column({ type: 'varchar', length: 20 })
  status: string

  @Column({ name: 'source_file_name', type: 'varchar', length: 500, default: '' })
  sourceFileName: string

  @Column({ name: 'created_by', type: 'integer', nullable: true })
  createdBy: number | null

  // ── 首营审核扩展列 ──

  /** PDF 文件大小（byte） */
  @Column({ name: 'file_size', type: 'bigint', nullable: true })
  fileSize: number | null

  /** MinIO 对象 key（PDF 原文件），页面图按 `<fileKey minus .pdf>-page-N.png` 规则推导 */
  @Column({ name: 'file_key', type: 'varchar', length: 512, nullable: true })
  fileKey: string | null

  /** PDF 页数 */
  @Column({ type: 'smallint', default: 1 })
  pages: number

  /** 当前审核节点：存角色编码 goods/quality/it；stored 为入库终态（非审批角色） */
  @Column({ type: 'varchar', length: 20, default: 'goods' })
  node: string

  /** AI 识别结果 JSON（draft.v1）的 MinIO 对象 key */
  @Column({ name: 'ocr_draft_key', type: 'varchar', length: 512, nullable: true })
  ocrDraftKey: string | null

  /** 识别失败原因 */
  @Column({ name: 'ocr_error', type: 'text', nullable: true })
  ocrError: string | null

  /** AI 审核提示（missing_fields/warnings/ocr_typo_risk 等） */
  @Column({ name: 'review_hints', type: 'jsonb', nullable: true })
  reviewHints: Record<string, unknown> | null

  /** 最近一次识别的 PI 运行 ID（First-Time_Drug_Information_Extraction 工作流），重新识别时覆盖 */
  @Column({ name: 'pi_run_id', type: 'varchar', length: 36, nullable: true })
  piRunId: string | null

  /** 识别完成时间（识别成功回填时写入） */
  @Column({ name: 'recognized_at', type: 'timestamptz', nullable: true })
  recognizedAt: Date | null

  /** 表单联动规则（过渡期兼容：联动随 form_data 原文存储） */
  @Column({ name: 'form_linkages', type: 'jsonb', nullable: true })
  formLinkages: Array<Record<string, unknown>> | null

  /**
   * 药品字段 JSON（单层，对齐业务基础数据 cells 做法）：一条药品的全部字段定义、值、
   * OCR 溯源打包在一个 jsonb 里。人工修改就地覆盖字段 value 并标记 source=manual，
   * evidence 永久保留（字段核对页绿点标记的依据）。
   */
  @Column({ name: 'form_data', type: 'jsonb', nullable: true })
  formData: Record<string, unknown> | null

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date

  /** 软删除时间：非空即视为已删除，所有查询都过滤 deletedAt IS NULL */
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null

  /** 软删除操作人 */
  @Column({ name: 'deleted_by', type: 'integer', nullable: true })
  deletedBy: number | null
}
