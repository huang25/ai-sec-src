// 字典项通用查询 API（下拉框/标签渲染复用）
// 后端：nest-admin src/modules/system/dict-item/dict-item.controller.ts
// 路由：GET /api/system/dict-item/list-by-code（全局前缀 /api + system 模块前缀 + dict-item，
// 无需权限码，仅登录即可）

import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

/** 字典项实体（list-by-code 返回，非分页） */
export interface DictItemOption {
  id: number
  /** 显示名称（下拉框用 label 展示） */
  label: string
  /** 提交值（用 value 提交） */
  value: string
  /** 排序号 */
  orderNo?: number
  /** 状态：1 启用，0 停用（前端只取 1） */
  status: number
  remark?: string | null
  createdAt?: string
  updatedAt?: string
  creator?: string | null
  updater?: string | null
}

/** 按字典类型编码查询字典项列表 GET /api/system/dict-item/list-by-code */
export async function dictItemListByCode(
  params: { typeCode: string },
  options?: RequestOptions,
) {
  return request<DictItemOption[]>('/api/system/dict-item/list-by-code', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  })
}
