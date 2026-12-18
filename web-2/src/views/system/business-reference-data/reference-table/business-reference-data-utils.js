import { DS_EXTENSIONS, DS_MAX_BYTES } from './business-reference-data-state.mjs'

/** 文件名去掉扩展名，作为基础数据表默认名称 */
export function baseName(fileName) {
  return String(fileName || '').replace(/\.[^.]+$/, '')
}

/** 上传前的前端校验：扩展名、空文件、体积 */
export function validateFile(file) {
  const lower = String(file?.name || '').toLowerCase()
  if (!DS_EXTENSIONS.some(ext => lower.endsWith(ext))) {
    return `仅支持 ${DS_EXTENSIONS.join(' / ')}`
  }
  if (!file.size) {
    return '文件为空'
  }
  if (file.size > DS_MAX_BYTES) {
    return `单文件上限 ${DS_MAX_BYTES / 1024 / 1024} MB`
  }
  return ''
}

/** 按需加载 xlsx（旧数据迁移与导出用） */
export async function importXlsx() {
  const module = await import('xlsx')
  return module.default ?? module
}

/** 用接口返回的最新详情同步列表项与当前详情页 */
export function applyDetail(ds, updated) {
  if (ds.current?.id === updated.id) {
    ds.current = { ...ds.current, ...updated }
  }
  const index = ds.items.findIndex(item => item.id === updated.id)
  if (index >= 0) {
    ds.items.splice(index, 1, { ...ds.items[index], ...updated })
  }
}

/** 大表导出走流式 CSV 的阈值（行） */
export const CSV_EXPORT_THRESHOLD = 5000

/** 触发浏览器下载 */
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
