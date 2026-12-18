import { useUserStore } from '@/store/modules/user'
import { baseApiUrl, handleExpiredSession, request } from '@/utils/request'

export interface DrugItem {
  id: string
  name: string
  status: string
  node: string
  sourceFileName: string
  /** 「药品分类」字段值（列表/药品切换器展示用） */
  category?: string
  fileSize: number | null
  pages: number
  createdAt: string
  updatedAt: string
  /** 最后操作节点的编码（接口返回；列表统一展示「当前节点」= node，暂未直接用于展示） */
  reviewedNode?: string | null
  /** 最后操作时间（ISO）：该药品最近一次任意动作（通过/驳回/暂存），与「操作记录」弹窗同源 */
  reviewedAt?: string | null
}

/** 列表口径：pending=待核对（当前节点是我的）；reviewed=已核对（我节点通过核对过的） */
export type DrugReviewState = 'pending' | 'reviewed'

/** 入库队列口径（管理员 / IT 终审视角）：toStore=待入库（node≠stored）；inStore=已入库（node=stored） */
export type DrugStoreState = 'toStore' | 'inStore'

export interface DrugDetail extends DrugItem {
  pageImages: { page: number, url: string }[]
  ocrDraftKey: string | null
  ocrError: string | null
  reviewHints: Record<string, unknown> | null
  /** 药品字段 JSON（单层）：字段定义+值+OCR 溯源，字段核对页动态构建表单的唯一依据 */
  formData: Record<string, unknown> | null
}

export interface DrugPage {
  items: DrugItem[]
  total: number
  page: number
  pageSize: number
}

/** 操作记录（后端已把 pass 日志的节点反推成实际操作节点，并附中文操作人） */
export interface DrugReviewLog {
  id: number
  /** 实际操作节点编码（goods/quality/it/stored） */
  node: string
  /** pass=通过 / reject=驳回 / save=暂存 */
  action: string
  comment: string | null
  operatorId: number
  /** 中文名优先，回退登录名 */
  operatorName: string
  createdAt: string
}

/** 操作记录分页结果（按操作时间倒序） */
export interface DrugReviewLogPage {
  items: DrugReviewLog[]
  total: number
  page: number
  pageSize: number
}

export interface DrugExportFile {
  blob: Blob
  fileName: string
}

/** 导出药品列表 xlsx：响应是二进制文件，不走 JSON request，带 token fetch 后交 Blob 保存 */
async function exportDrugs(): Promise<DrugExportFile> {
  const token = useUserStore().token
  const response = await fetch(`${(baseApiUrl || '').replace(/\/$/, '')}/api/pharmacy-drug/export`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    handleExpiredSession(body?.code ?? response.status, body?.message)
    throw new Error(body?.message || '导出失败，请稍后重试')
  }
  const disposition = response.headers.get('Content-Disposition') || ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return {
    blob: await response.blob(),
    fileName: encoded ? decodeURIComponent(encoded[1]) : (plain ? plain[1] : ''),
  }
}

export const drugApi = {
  list(params: { page?: number, pageSize?: number, search?: string, status?: string, node?: string, reviewState?: DrugReviewState, storeState?: DrugStoreState, /** all=不按队列收敛，列全部药品（资料页「切换药品」用） */ scope?: 'queue' | 'all', /** 导入时间区间（YYYY-MM-DD，含首尾两天，北京时间切日） */ startDate?: string, endDate?: string }) {
    return request<DrugPage>('/api/pharmacy-drug', { method: 'GET', params })
  },

  detail(id: string) {
    return request<DrugDetail>(`/api/pharmacy-drug/${encodeURIComponent(id)}`, { method: 'GET' })
  },

  importPdf(files: File[], mode: 'fast' | 'precise' = 'fast') {
    const form = new FormData()
    for (const file of files)
      form.append('file', file)
    return request<{
      /** 实际建档的文件 */
      items: { id: string, status: string, pages: number, runId: string | null, recognizeError: string | null }[]
      /** 按文件名去重后跳过的文件 */
      skipped: { fileName: string, reason: string }[]
    }>('/api/pharmacy-drug/import', {
      method: 'POST',
      data: form,
      params: { mode },
      // 一次请求可带任意多份 PDF，与后端导入接口的 @Timeout 保持一致
      timeout: 600000,
    })
  },

  /**
   * 导入前查重（只传文件名，不传内容）：返回库中已存在同名药品的文件。
   * 仅用于把「将跳过」提前告知；最终去重仍由导入接口完成。
   */
  checkImportDuplicates(fileNames: string[]) {
    return request<{ duplicates: { fileName: string, existingName: string }[] }>('/api/pharmacy-drug/import/check', {
      method: 'POST',
      data: { fileNames },
    })
  },

  /** 重新识别：异步提交 First-Time 药品信息提取工作流（仅待识别/识别失败可触发） */
  recognize(id: string, mode: 'fast' | 'precise' = 'fast') {
    return request<{ id: string, status: string, runId: string }>(`/api/pharmacy-drug/${encodeURIComponent(id)}/recognize`, {
      method: 'POST',
      data: { mode },
    })
  },

  applyOcr(id: string, draft: unknown) {
    return request<{ id: string, status: string }>(`/api/pharmacy-drug/${encodeURIComponent(id)}/ocr`, {
      method: 'POST',
      data: draft,
    })
  },

  /** 暂存字段核对：批量保存字段值并记录审核日志（values 后端就地写入 form_data） */
  saveDraft(id: string, values: Record<string, unknown>) {
    return request<{ id: string, node: string, savedAt: string, fields: number }>(`/api/pharmacy-drug/${encodeURIComponent(id)}/draft`, {
      method: 'POST',
      data: { values },
    })
  },

  review(id: string, action: 'pass' | 'reject' | 'save', comment?: string) {
    return request<{ id: string, node: string, action: string }>(`/api/pharmacy-drug/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      data: { action, comment },
    })
  },

  reviewLogs(id: string, params: { page?: number, pageSize?: number } = {}) {
    return request<DrugReviewLogPage>(`/api/pharmacy-drug/${encodeURIComponent(id)}/review-logs`, { method: 'GET', params })
  },

  /** 软删除药品（仅 goods 节点/admin，stored 不可删；名下资料一并软删） */
  remove(id: string) {
    return request<{ id: string }>(`/api/pharmacy-drug/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  exportDrugs,
}
