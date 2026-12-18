import { useUserStore } from '@/store/modules/user'
import { baseApiUrl, handleExpiredSession, request } from '@/utils/request'

export interface PharmacyMaterialItem {
  id: number
  name: string
  size: number
  category: string
  uploadedAt: string
}

export interface PharmacyMaterialPage {
  items: PharmacyMaterialItem[]
  /** 当前筛选条件下的总数 */
  total: number
  /** 未筛选的资料总数，用于页头计数 */
  allTotal: number
  page: number
  pageSize: number
}

export type MaterialUploadStatus = 'added' | 'skipped' | 'failed'

export interface MaterialUploadResult {
  name: string
  status: MaterialUploadStatus
  reason?: string
  id?: number
}

export interface MaterialUploadResponse {
  results: MaterialUploadResult[]
  added: number
  skipped: number
  failed: number
}

export interface MaterialPreview {
  id: number
  name: string
  kind: 'pdf' | 'image'
  url: string
}

export interface MaterialDownloadFile {
  blob: Blob
  fileName: string
  skipped: number
}

export interface ListMaterialParams {
  page: number
  pageSize: number
  keyword?: string
  category?: string
  /** 上传时间区间（YYYY-MM-DD，含首尾两天，北京时间切日） */
  startDate?: string
  endDate?: string
}

const root = '/api/pharmacy-agent'
const segment = (value: string | number) => encodeURIComponent(String(value))
const DOWNLOAD_TIMEOUT_MS = 300000

async function downloadFile(path: string, init: RequestInit = {}, timeoutMessage = '下载超时，请稍后重试'): Promise<MaterialDownloadFile> {
  const token = useUserStore().token
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    const response = await fetch(`${(baseApiUrl || '').replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      handleExpiredSession(body?.code ?? response.status, body?.message)
      throw new Error(body?.message || '下载失败，请稍后重试')
    }
    const skipped = Number(response.headers.get('X-Skipped-Count') || 0)
    return {
      blob: await response.blob(),
      fileName: fileNameFromDisposition(response.headers.get('Content-Disposition') || ''),
      skipped: Number.isFinite(skipped) ? skipped : 0,
    }
  }
  catch (error) {
    if ((error as DOMException)?.name === 'AbortError') {
      throw new Error(timeoutMessage)
    }
    throw error
  }
  finally {
    clearTimeout(timer)
  }
}

function fileNameFromDisposition(value: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1])
    }
    catch {
      return encoded[1]
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(value)
  return plain ? plain[1] : ''
}

/** 触发浏览器保存 Blob；资料下载统一走这里 */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName || 'download'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 资料一律挂在药品下：访问边界是药品 id（UUID 不可枚举），不是登录人租户 */
const drugMaterials = (drugId: string) => `${root}/drugs/${segment(drugId)}/materials`

export const pharmacyMaterialsApi = {
  list(drugId: string, params: ListMaterialParams) {
    return request<PharmacyMaterialPage>(drugMaterials(drugId), {
      method: 'GET',
      params,
    })
  },
  upload(drugId: string, files: File[]) {
    const form = new FormData()
    for (const file of files) {
      form.append('files', file, file.name)
    }
    return request<MaterialUploadResponse>(drugMaterials(drugId), {
      method: 'POST',
      data: form,
      // 20 个 20 MB 文件在慢网络下可能超过默认 10s
      timeout: 300000,
    })
  },
  updateCategory(drugId: string, id: number, category: string) {
    return request<PharmacyMaterialItem>(`${drugMaterials(drugId)}/${segment(id)}`, {
      method: 'PATCH',
      data: { category },
    })
  },
  remove(drugId: string, id: number) {
    return request<{ id: number }>(`${drugMaterials(drugId)}/${segment(id)}`, { method: 'DELETE' })
  },
  batchRemove(drugId: string, ids: number[]) {
    return request<{ deleted: number, missing: number }>(`${drugMaterials(drugId)}/batch-delete`, {
      method: 'POST',
      data: { ids },
    })
  },
  preview(drugId: string, id: number) {
    return request<MaterialPreview>(`${drugMaterials(drugId)}/${segment(id)}/preview`, { method: 'GET' })
  },
  /** 预览元信息里的 url 为同源路径；带鉴权 fetch 成 Blob，避免 iframe 直连对象存储或丢失 token */
  previewFile(url: string) {
    return downloadFile(url, {}, '预览超时，请稍后重试')
  },
  download(drugId: string, id: number) {
    return downloadFile(`${drugMaterials(drugId)}/${segment(id)}/download`)
  },
  batchDownload(drugId: string, ids: number[]) {
    return downloadFile(`${drugMaterials(drugId)}/batch-download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }, '打包失败，请稍后重试或减少下载数量')
  },
}
