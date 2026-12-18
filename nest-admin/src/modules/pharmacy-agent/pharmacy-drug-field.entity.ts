import { Column, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm'

/**
 * 药品字段表：每个药品的每个识别字段一行（首营字段核对持久化）。
 *
 * 存储 AI 识别值 + OCR 定位信息（page/bbox）+ 人工修改后的值。
 * drug_id / tenant_id 对齐 pharmacy_drugs 复合主键口径。
 * ocr_status: ok 已识别 / missing 未识别 / derived 推导值。
 * value_source: 识别（AI 原值）/ 手工（人工修改）/ 推导。
 */
@Entity({ name: 'pharmacy_drug_fields' })
@Unique('uq_pharmacy_drug_field', ['tenantId', 'drugId', 'fieldCode'])
@Index('idx_pharmacy_drug_field_list', ['tenantId', 'drugId'])
export class PharmacyDrugFieldEntity {
  @PrimaryGeneratedColumn()
  id: number

  @Column({ name: 'tenant_id', type: 'varchar', length: 100 })
  tenantId: string

  /** 关联 pharmacy_drugs.id（varchar 快照主键） */
  @Column({ name: 'drug_id', type: 'varchar', length: 80 })
  drugId: string

  @Column({ name: 'field_code', type: 'varchar', length: 40, comment: '字段编码：name/spec/form/approval...' })
  fieldCode: string

  @Column({ name: 'field_label', type: 'varchar', length: 40, comment: '字段中文名' })
  fieldLabel: string

  @Column({ name: 'field_group', type: 'varchar', length: 20, comment: '分组：basic/approval/maker/leaflet' })
  fieldGroup: string

  @Column({ name: 'field_value', type: 'text', nullable: true, comment: '字段值（人工修改后更新此列）' })
  fieldValue: string | null

  @Column({ name: 'ocr_status', type: 'varchar', length: 10, default: 'missing', comment: 'ok/missing/derived' })
  ocrStatus: string

  @Column({ name: 'ocr_page', type: 'smallint', nullable: true, comment: '识别到该字段的 PDF 页码（1-based）' })
  ocrPage: number | null

  @Column({ name: 'ocr_bbox', type: 'jsonb', nullable: true, comment: '归一化坐标 [x1,y1,x2,y2]（0-1）' })
  ocrBbox: number[] | null

  @Column({ name: 'ocr_method', type: 'varchar', length: 40, nullable: true, comment: '识别方法：value/manual_augment/derive_from_xxx' })
  ocrMethod: string | null

  @Column({ name: 'value_source', type: 'varchar', length: 10, default: '识别', comment: '识别/手工/推导' })
  valueSource: string

  // ── 表单定义列（form-data.v1 动态表单：字段核对页从字段表动态构建） ──

  /** 控件类型：input/inputNumber/select/radio/checkbox/switch（textarea 由 fieldProps.textarea 表达） */
  @Column({ name: 'field_type', type: 'varchar', length: 20, default: 'input', comment: '控件类型' })
  fieldType: string

  /** 字段排序（升序） */
  @Column({ name: 'field_order', type: 'integer', default: 0, comment: '字段排序' })
  fieldOrder: number

  /** 是否必填 */
  @Column({ type: 'boolean', default: false, comment: '是否必填' })
  required: boolean

  /** 栅格占位（24 栅格，默认 12 两列） */
  @Column({ name: 'field_span', type: 'smallint', nullable: true, comment: '栅格占位' })
  fieldSpan: number | null

  /** 输入提示 */
  @Column({ type: 'varchar', length: 200, nullable: true, comment: '输入提示' })
  placeholder: string | null

  /** 控件透传配置（maxlength/textarea/rows/showSearch/allowClear 等） */
  @Column({ name: 'field_props', type: 'jsonb', nullable: true, comment: '控件透传配置' })
  fieldProps: Record<string, unknown> | null

  /** 候选集配置：static {source,items} 或 remote {source,remote,fallback,...} */
  @Column({ name: 'field_options', type: 'jsonb', nullable: true, comment: '候选集配置' })
  fieldOptions: Record<string, unknown> | null

  /** 分组中文名（冗余存每行，表单动态构建无需二次查询） */
  @Column({ name: 'group_label', type: 'varchar', length: 40, nullable: true, comment: '分组中文名' })
  groupLabel: string | null

  /** 分组排序（升序） */
  @Column({ name: 'group_order', type: 'smallint', nullable: true, comment: '分组排序' })
  groupOrder: number | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date
}
