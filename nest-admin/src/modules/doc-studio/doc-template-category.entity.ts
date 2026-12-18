import { Column, Entity } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 模板分类（模板中心「分类管理」弹框维护）。
 *
 * 复用既有 `public.doc_categories` 表：
 * - 列名 `sort_order`（不是 order_no），越小越靠前；
 * - `name` 有全局唯一约束 UQ_f78441dad159fe39dd9b0f5c3e8，重名直接由数据库拦截。
 *
 * 该表没有 created_by：分类是平台级字典，不区分创建人。
 */
@Entity({ name: 'doc_categories' })
export class DocTemplateCategoryEntity extends CommonEntity {
  @Column({ type: 'varchar', length: 24 })
  name: string

  /** 排序序号，上移/下移即两两交换该值 */
  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number
}
