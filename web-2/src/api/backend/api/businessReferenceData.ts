import { request } from '@/utils/request'

/** 为服务端的 30 秒导出截止和 HTTP 错误响应预留传输余量。 */
export const REFERENCE_EXPORT_REQUEST_TIMEOUT_MS = 40_000

/** 权限码：与后端 definePermission('system:business-reference-data', [...]) 保持一致 */
export const BUSINESS_REFERENCE_DATA_PERMISSIONS = {
  list: 'system:business-reference-data:list',
  import: 'system:business-reference-data:import',
  update: 'system:business-reference-data:update',
  delete: 'system:business-reference-data:delete',
  export: 'system:business-reference-data:export',
} as const

export interface ReferenceTableItem {
  id: string
  name: string
  description: string
  tags: string[]
  rowCount: number
  /** 全部未删除列数 */
  columnCount: number
  /** 有效列数（实时统计，随"有效列"开关变化） */
  activeColumnCount: number
  fileName: string
  fileSize: number
  importedAt: string | null
  updatedAt: string
  createdAt: string
}

export interface ReferenceColumn {
  id: string
  label: string
  ord: number
  active: boolean
  present: boolean
}

export interface ReferenceTableDetail extends ReferenceTableItem {
  columns: ReferenceColumn[]
}

export interface ReferenceRowItem {
  id: string
  ord: number
  cells: Record<string, string>
  origin: 'file' | 'manual' | 'append'
  manualColumns: string[]
  updatedAt: string
}

export interface ReferenceRowPage {
  items: ReferenceRowItem[]
  total: number
  page: number
  pageSize: number
}

export interface ReferenceDeleteResult {
  deleted: boolean
  message?: string
}

/** 追加数据时被拦下的冲突行 */
export interface ReferenceAppendConflict {
  /** 文件中的数据行号，从 1 开始 */
  index: number
  sample: string
  /** existing=与现有数据重复；file=与文件内其他行重复 */
  reason: 'existing' | 'file'
}

export interface ReferenceImportPreview {
  valid?: boolean
  sheetNames?: string[]
  errors?: Array<{ row: number, column?: string, reason: string }>
  dryRun: true
  mode?: 'create' | 'reimport' | 'append' | 'manual'
  name?: string
  sourceId?: string
  fileName?: string
  fileSize?: number
  checksum?: string
  duplicateFile?: boolean
  sheetName?: string
  columnCount?: number
  rowCount?: number
  columns?: string[] | { total: number, matched: number, added: string[], missing: string[] }
  /** 首次导入：文件里的全部列（含已取消），用于渲染可点击的列标签 */
  fileColumns?: string[]
  /** 首次导入：本次被取消、不录入系统的列 */
  excludedColumns?: string[]
  /** 重导入/追加：列结构不一致，可直接用当前文件新建基础数据表 */
  columnMismatch?: boolean
  /** 追加预览：与现有数据或文件内其他行重复的行（最多 20 条，总数看 summary.duplicated） */
  conflicts?: ReferenceAppendConflict[]
  warnings: string[]
  summary?: ReferenceDiffSummary
}

/** 重导入/追加的差异口径：重复按整行内容指纹计算 */
export interface ReferenceDiffSummary {
  existing: number
  duplicated: number
  added: number
  removed: number
  /** 上一版被人工改过、本次按文件内容覆盖的行数 */
  manualOverwritten: number
  duplicateInFile: number
  duplicateSamples: Array<{ index: number, duplicateOf: number, sample: string }>
  /** 可带入的增量行数（手工新增 + 追加），仅重导入返回 */
  incrementalAvailable?: number
  /** 本次实际带入新版本的增量行数 */
  incrementalBring?: number
}

export interface ReferenceTagSuggestion {
  tag: string
  usageCount: number
  lastUsedAt: string | null
}

export interface ReferenceExportResult {
  fileName: string
  matrix: string[][]
  columnCount: number
  rowCount: number
}

function importForm(file: Blob, fileName: string) {
  const form = new FormData()
  form.append('file', file, fileName)
  return form
}

/**
 * 基础数据表接口。
 *
 * 约定：所有列表/详情都以后端为准，浏览器不再保存业务数据；
 * 重新导入与追加数据都先 dryRun 取差异，用户确认后再 apply。
 */
export const businessReferenceDataApi = {
  list(params: { page?: number, pageSize?: number, keyword?: string, tag?: string, /** 创建时间区间（YYYY-MM-DD，含首尾两天，北京时间切日） */ startDate?: string, endDate?: string }) {
    return request<{ items: ReferenceTableItem[], total: number, page: number, pageSize: number }>('/api/system/business-reference-data', { method: 'GET', params })
  },

  detail(id: string) {
    return request<ReferenceTableDetail>(`/api/system/business-reference-data/${id}`, { method: 'GET' })
  },

  create(payload: { name: string, description?: string, tags?: string[] }) {
    return request<ReferenceTableDetail>('/api/system/business-reference-data', { method: 'POST', data: payload })
  },

  update(id: string, payload: { name?: string, description?: string, tags?: string[] }) {
    return request<ReferenceTableDetail>(`/api/system/business-reference-data/${id}`, { method: 'PATCH', data: payload })
  },

  remove(id: string) {
    return request<{ deleted: boolean }>(`/api/system/business-reference-data/${id}`, { method: 'DELETE' })
  },

  importPreview(file: Blob, fileName: string, meta: { name?: string, tags?: string, description?: string, sheetName?: string, excludeColumns?: string }) {
    return request<ReferenceImportPreview>('/api/system/business-reference-data/import', {
      method: 'POST',
      data: importForm(file, fileName),
      params: { ...meta, dryRun: 'true' },
      timeout: 120000,
    })
  },

  importCommit(file: Blob, fileName: string, meta: { name?: string, tags?: string, description?: string, sheetName?: string, excludeColumns?: string }) {
    return request<ReferenceTableDetail>('/api/system/business-reference-data/import', {
      method: 'POST',
      data: importForm(file, fileName),
      params: { ...meta, dryRun: 'false' },
      timeout: 120000,
    })
  },

  reimportPreview(id: string, file: Blob, fileName: string, includeIncremental = true, sheetName?: string) {
    return request<ReferenceImportPreview>(`/api/system/business-reference-data/${id}/import`, {
      method: 'POST',
      data: importForm(file, fileName),
      params: { dryRun: 'true', includeIncremental: String(includeIncremental), sheetName },
      timeout: 120000,
    })
  },

  reimportCommit(id: string, file: Blob, fileName: string, includeIncremental = true, sheetName?: string) {
    return request<{ rowCount: number, columnCount: number, summary: ReferenceDiffSummary }>(`/api/system/business-reference-data/${id}/import`, {
      method: 'POST',
      data: importForm(file, fileName),
      params: { dryRun: 'false', includeIncremental: String(includeIncremental), sheetName },
      timeout: 120000,
    })
  },

  appendPreview(id: string, file: Blob, fileName: string, sheetName?: string) {
    return request<ReferenceImportPreview>(`/api/system/business-reference-data/${id}/append`, {
      method: 'POST',
      data: importForm(file, fileName),
      params: { dryRun: 'true', sheetName },
      timeout: 120000,
    })
  },

  /** 追加不生成版本：写入当前版本，返回当前行数 */
  appendCommit(id: string, file: Blob, fileName: string, sheetName?: string) {
    return request<{ rowCount: number, columnCount: number, added: number, summary: ReferenceDiffSummary }>(`/api/system/business-reference-data/${id}/append`, {
      method: 'POST',
      data: importForm(file, fileName),
      params: { dryRun: 'false', sheetName },
      timeout: 120000,
    })
  },

  columns(id: string) {
    return request<ReferenceColumn[]>(`/api/system/business-reference-data/${id}/columns`, { method: 'GET' })
  },

  updateColumn(id: string, columnId: string, payload: { active?: boolean, label?: string }) {
    return request<ReferenceColumn[]>(`/api/system/business-reference-data/${id}/columns/${columnId}`, { method: 'PATCH', data: payload })
  },

  /** 批量切换有效列：前端防抖合并后一次提交，避免连续点击触发接口限流 */
  updateColumns(id: string, changes: Array<{ columnId: string, active: boolean }>) {
    return request<ReferenceColumn[]>(`/api/system/business-reference-data/${id}/columns`, { method: 'PATCH', data: { changes } })
  },

  rows(id: string, params: { page?: number, pageSize?: number, keyword?: string }) {
    return request<ReferenceRowPage>(`/api/system/business-reference-data/${id}/rows`, { method: 'GET', params })
  },

  createRow(id: string, cells: Record<string, string>) {
    return request<{ rowCount: number }>(`/api/system/business-reference-data/${id}/rows`, { method: 'POST', data: { cells } })
  },

  updateRow(id: string, rowId: string, payload: { changes?: Record<string, string>, expectedUpdatedAt?: string }) {
    return request<ReferenceRowItem>(`/api/system/business-reference-data/${id}/rows/${rowId}`, { method: 'PATCH', data: payload })
  },

  removeRow(id: string, rowId: string) {
    return request<{ deleted: boolean, rowCount: number }>(`/api/system/business-reference-data/${id}/rows/${rowId}`, { method: 'DELETE' })
  },

  batchRows(id: string, ids: string[]) {
    return request<{ deleted: number, rowCount: number }>(`/api/system/business-reference-data/${id}/rows/batch`, {
      method: 'POST',
      data: { ids, action: 'delete' },
    })
  },

  exportPurpose(id: string, purpose: 'business' | 'maintenance') {
    return request<ReferenceExportResult>(`/api/system/business-reference-data/${id}/export/${purpose}`, { method: 'GET', timeout: REFERENCE_EXPORT_REQUEST_TIMEOUT_MS, showErrorMsg: false })
  },

  exportMatrix(id: string, scope: 'active' | 'all') {
    return request<ReferenceExportResult>(`/api/system/business-reference-data/${id}/export`, { method: 'GET', params: { scope }, timeout: REFERENCE_EXPORT_REQUEST_TIMEOUT_MS })
  },

  tagSuggestions(keyword?: string) {
    return request<ReferenceTagSuggestion[]>('/api/system/business-reference-data/tags', { method: 'GET', params: { keyword } })
  },
}
