// 数据源能力 API（system/data-source/capabilities）
// 后端：nest-admin src/modules/datasource/capability/capability.controller.ts
// 路由前缀：/api/system/data-source

import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

/** 能力状态 */
export type CapabilityStatus = 'active' | 'disabled'

/** 能力实体（对应 sys_ds_capability_config，后端返回字段为 capabilityCode） */
export interface CapabilityEntity {
  id: number
  datasourceId: number
  /** 能力编码（全局唯一） */
  capabilityCode: string
  /** 能力名称 */
  name: string
  /** 能力描述（给模型看的工具描述） */
  description?: string
  /** MCP 工具入参 JSON Schema（properties 每项带 description，required 列必填，additionalProperties=false，原样透传为 tools/list 的 inputSchema） */
  inputSchema?: Record<string, any>
  /** 输出列白名单 */
  outputColumns?: string[]
  /** 敏感列打码（加密输出参数） */
  maskColumns?: string[]
  /** 查询 SQL */
  sqlText?: string
  /** 状态 */
  status: CapabilityStatus
  remark?: string
  createBy?: number
  updateBy?: number
  createdAt?: string
  updatedAt?: string
}

/** 新建/编辑能力入参 */
export interface CapabilityDto {
  /** 小写字母开头，仅小写字母/数字/下划线，2~64 位，全局唯一 */
  code: string
  /** 1~128 位 */
  name: string
  /** 1~1024 位，给模型看的工具描述（必填） */
  description: string
  /** 只读 SELECT，命名参数 :name 占位，最长 10000（必填） */
  sqlText: string
  /** MCP 工具入参 JSON Schema：properties 的 key 对应 SQL 的 :name 参数且每项需 description；required 列必填；additionalProperties 默认 false */
  inputSchema?: Record<string, any>
  /** 「加密/打码列」多选，如 ["id_card_no","phone"] */
  maskColumns?: string[]
  /** 暂不处理，可不传 */
  outputColumns?: string[]
  /** 最长 512 位 */
  remark?: string
  /** 仅更新时可用 */
  status?: CapabilityStatus
}

/** 列表查询入参 */
export interface CapabilityListParams extends API.PageParams {
  keyword?: string
  status?: CapabilityStatus
}

/** 获取能力列表（按数据源） */
export async function capabilityList(
  datasourceId: number,
  params: CapabilityListParams,
  options?: RequestOptions,
) {
  return request<{
    items?: CapabilityEntity[]
    meta?: API.PaginationResult
  }>(`/api/system/data-source/${datasourceId}/capabilities`, {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  })
}

/** 获取能力详情 */
export async function capabilityDetail(id: number, options?: RequestOptions) {
  return request<CapabilityEntity>(`/api/system/data-source/capabilities/${id}`, {
    method: 'GET',
    ...(options || {}),
  })
}

/** 新增能力 */
export async function capabilityCreate(
  datasourceId: number,
  body: CapabilityDto,
  options?: RequestOptions,
) {
  return request<void>(`/api/system/data-source/${datasourceId}/capabilities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '创建成功' }),
  })
}

/** 更新能力（含启用/停用，传 status） */
export async function capabilityUpdate(
  id: number,
  body: Partial<CapabilityDto>,
  options?: RequestOptions,
) {
  return request<void>(`/api/system/data-source/capabilities/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '更新成功' }),
  })
}

/** 删除能力 */
export async function capabilityDelete(id: number, options?: RequestOptions) {
  return request<void>(`/api/system/data-source/capabilities/${id}`, {
    method: 'DELETE',
    ...(options || { successMsg: '删除成功' }),
  })
}

/** 角色（授权弹窗数据源，对应能力专用的轻量角色列表接口） */
export interface GrantRoleItem {
  id: number
  /** 角色名 */
  name: string
  /** 角色标识 */
  value: string
  /** 1 启用 0 禁用 */
  status: number
}

/**
 * 获取能力授权用角色候选列表（启用角色、最多 100 个）。
 * GET /api/system/data-source/capabilities/roles
 * 该接口仅需 system:capability:grant 权限，不依赖 system:role:list。
 */
export async function grantRoleList(options?: RequestOptions) {
  return request<GrantRoleItem[]>('/api/system/data-source/capabilities/roles', {
    method: 'GET',
    ...(options || {}),
  })
}

/** 查询能力已授权角色 ID 列表 GET /api/system/data-source/capabilities/:id/roles */
export async function capabilityRoleList(id: number, options?: RequestOptions) {
  return request<number[]>(`/api/system/data-source/capabilities/${id}/roles`, {
    method: 'GET',
    ...(options || {}),
  })
}

/** 全量设置能力授权（roleIds = 保存后的完整授权集合，传 [] 取消全部） PUT /api/system/data-source/capabilities/:id/roles */
export async function capabilityRoleGrant(id: number, roleIds: number[], options?: RequestOptions) {
  return request<void>(`/api/system/data-source/capabilities/${id}/roles`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    data: { roleIds },
    ...(options || { successMsg: '授权已更新' }),
  })
}
