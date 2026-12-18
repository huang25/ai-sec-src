/**
 * DynamicTable 分页语义判定与回写计算。
 *
 * 组件的分页状态（current / pageSize / total）只有一份，但调用方式有三类：
 * 1. 内置请求（data-request）：total 由 fetchData 按接口响应写入；
 * 2. 数据源 + 服务端分页（data-source + pagination.total + paginationMode='server'）：total 归调用方；
 * 3. 数据源 + 客户端分页（data-source 且没有显式 total）：total 只能按当前数据条数推导。
 *
 * 只有第 3 类允许「按条数回写 total」。把第 2 类误判成第 3 类时，本页条数会覆盖服务端总数、
 * 页码被夹回第 1 页，表现为「页码 1 + 第 2 页数据」，第一页再也取不回来。
 */

/** auto：按调用方是否给了显式 total 推断；client：前端切片；server：total 由调用方维护 */
export type PaginationMode = 'auto' | 'client' | 'server'

interface PaginationLike {
  total?: unknown
}

/** 调用方是否自己维护分页总数（服务端分页） */
export function isServerPaged(mode: PaginationMode | undefined, pagination: unknown): boolean {
  if (mode === 'server') {
    return true
  }
  if (mode === 'client') {
    return false
  }
  const config = pagination as PaginationLike | null | undefined
  return !!config && typeof config === 'object' && typeof config.total === 'number'
}

export interface DataPaginationSync {
  total: number
  current: number
}

/**
 * 数据源变化后需要回写的分页状态；服务端分页返回 null，表示调用方拥有 total，不要覆盖。
 */
export function nextPaginationFromData(params: {
  mode?: PaginationMode
  pagination: unknown
  current?: number
  pageSize?: number
  dataLength: number
  defaultPageSize: number
}): DataPaginationSync | null {
  if (isServerPaged(params.mode, params.pagination)) {
    return null
  }
  const pageSize = Number(params.pageSize) > 0 ? Number(params.pageSize) : params.defaultPageSize
  const pageCount = Math.max(1, Math.ceil(params.dataLength / pageSize))
  return {
    total: params.dataLength,
    current: Math.min(Number(params.current) || 1, pageCount),
  }
}

/** 按 a.b.c 形式取值，取不到返回 undefined */
function pickField(source: unknown, fieldPath: string): unknown {
  return fieldPath
    .split('.')
    .reduce<unknown>(
      (current, key) => (current == null ? undefined : (current as Record<string, unknown>)[key]),
      source,
    )
}

/**
 * 从接口响应里取总条数：显式 totalField 优先，其次兼容 `{ items, total }` 形状的新接口。
 * 都取不到返回 NaN，调用方沿用既有的「按 0 处理」兜底。
 */
export function resolveResultTotal(response: unknown, totalField: string): number {
  if (Array.isArray(response)) {
    return response.length
  }
  const configured = pickField(response, totalField)
  return Number(configured ?? pickField(response, 'total'))
}
