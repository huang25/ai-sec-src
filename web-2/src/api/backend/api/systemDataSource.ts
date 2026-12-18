// 数据源管理 API
// 接口文档：datasource-api.md（nest-admin /api/system/data-source）
// 说明：后端模块已生成 swagger，此文件为手写接口层，如需可迁移至 openapi 生成流程。

import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

/** 数据源类型（后端存储值，大小写不敏感入参均会转小写；字典 datasource_type） */
export type DataSourceType = 'mysql' | 'postgres' | 'oracle' | 'dm'

/** 读写模式：readonly 只读 / readwrite 读写 */
export type DataSourceAccessMode = 'readonly' | 'readwrite'

/** 数据源状态 */
export type DataSourceStatus = 'active' | 'disabled'

/** 数据源实体 */
export interface DataSourceEntity {
  id: number
  /** 编码（唯一标识） */
  code: string
  /** 名称 */
  name: string
  /** 状态：active / disabled */
  status: DataSourceStatus
  /** 是否启用（status=active 时为 true） */
  enabled?: boolean
  /** 类型：mysql / postgres / oracle / dm */
  dbType: DataSourceType
  /** JDBC 展示地址（由连接要素拼装） */
  jdbcUrl: string
  /** 主机 */
  host?: string
  /** 端口 */
  port?: number
  /** 库名 */
  dbName?: string
  /** 连接账号 */
  username: string
  /** 读写模式 */
  readWrite: DataSourceAccessMode
  /** 读写模式（同 readWrite，兼容旧字段名） */
  accessMode?: DataSourceAccessMode
  /** 连接池上限 */
  poolMax?: number
  /** 最近一次连接测试时间 */
  lastTestAt?: string | null
  /** 最近一次连接测试结果：success / failed */
  lastTestStatus?: 'success' | 'failed' | null
  /** 最近一次连接测试是否成功 */
  lastTestOk?: boolean | null
  /** 最近一次连接测试信息 */
  lastTestMessage?: string | null
  /** 备注 */
  remark?: string | null
  createdAt?: string
  updatedAt?: string
  /** 创建人/更新人用户名 */
  creator?: string | null
  updater?: string | null
}

/** 列表统计（全量，与当前页无关，统计卡从此处取值） */
export interface DataSourceOverview {
  /** 总数 */
  total: number
  /** 启用中数量 */
  enabled: number
  /** 可写数量 */
  writable: number
}

/** 列表分页 meta（标准分页 + overview 统计） */
export interface DataSourceListMeta {
  itemCount?: number
  totalItems?: number
  itemsPerPage?: number
  totalPages?: number
  currentPage?: number
  overview?: DataSourceOverview
}

/** 新建/编辑数据源入参 */
export interface DataSourceDto {
  /** 字母开头，字母/数字/下划线/短横线，2~64 位，全局唯一 */
  code: string
  /** 1~128 位 */
  name: string
  /** mysql / postgres / oracle / dm（也接受 MySQL / PostgreSQL，后端转小写） */
  type: DataSourceType
  /** 如 jdbc:mysql://host:3306/db，后端解析出 host/port/dbName 存库 */
  jdbcUrl: string
  /** 1~128 位，建议目标库只读账号 */
  username: string
  /** 1~256 位，AES-256-GCM 加密落库，接口永不回显；更新时留空 = 保持原密码 */
  password?: string
  /** readonly / readwrite，默认 readonly */
  accessMode?: DataSourceAccessMode
  /** 默认 true */
  enabled?: boolean
  /** 1~100，默认 5 */
  poolMax?: number
  /** 最长 512 位 */
  remark?: string
}

/** 列表查询入参 */
export interface DataSourceListParams extends API.PageParams {
  /** 按编码/名称模糊搜索 */
  keyword?: string
  /** 按类型筛选 */
  type?: DataSourceType
  /** 按状态筛选 */
  status?: DataSourceStatus
  /** 按读写模式筛选 */
  readWrite?: DataSourceAccessMode
}

/** 获取数据源列表 GET /api/system/data-source */
export async function dataSourceList(
  params: DataSourceListParams,
  options?: RequestOptions,
) {
  return request<{
    items?: DataSourceEntity[]
    meta?: DataSourceListMeta
  }>('/api/system/data-source', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  })
}

/** 获取数据源详情 GET /api/system/data-source/${param0} */
export async function dataSourceDetail(
  id: number,
  options?: RequestOptions,
) {
  return request<DataSourceEntity>(`/api/system/data-source/${id}`, {
    method: 'GET',
    ...(options || {}),
  })
}

/** 新建数据源 POST /api/system/data-source（成功返回 data=null） */
export async function dataSourceCreate(
  body: DataSourceDto,
  options?: RequestOptions,
) {
  return request<void>('/api/system/data-source', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '创建成功' }),
  })
}

/** 更新数据源 PUT /api/system/data-source/${param0}（成功返回 data=null） */
export async function dataSourceUpdate(
  id: number,
  body: Partial<DataSourceDto> & { status?: DataSourceStatus },
  options?: RequestOptions,
) {
  return request<void>(`/api/system/data-source/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '更新成功' }),
  })
}

/** 删除数据源 DELETE /api/system/data-source/${param0} */
export async function dataSourceDelete(id: number, options?: RequestOptions) {
  return request<void>(`/api/system/data-source/${id}`, {
    method: 'DELETE',
    ...(options || { successMsg: '删除成功' }),
  })
}

/** 连接测试 POST /api/system/data-source/${param0}/test */
export async function dataSourceTest(id: number, options?: RequestOptions) {
  return request<{
    ok: boolean
    message: string
    testedAt: string
    elapsedMs: number
  }>(`/api/system/data-source/${id}/test`, {
    method: 'POST',
    ...(options || {}),
  })
}
