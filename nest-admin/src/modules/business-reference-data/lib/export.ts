/** 导出相关纯函数：便于单测，也避免 service 里堆格式细节 */

/** 导出文件名：去掉路径非法字符，附日期 */
export function exportFileName(name: string, ext: string, now: Date = new Date()) {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '')
  const safeName = (name || '基础数据表').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
  return `${safeName}-${stamp}.${ext}`
}

/** CSV 单元格转义：含逗号/引号/换行时整体加引号，内部引号双写 */
export const MAINTENANCE_CSV_MARKER = '#business-reference-data/maintenance-csv-v1'

export function csvCell(value: string, maintenance = false) {
  const raw = `${value ?? ''}`
  const text = (maintenance && raw.startsWith('\'')) || /^\s*[=+@-]/.test(raw) || /^[\t\r\n]/.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** 一行数据转 CSV 文本（不含换行符） */
export function csvLine(cells: Array<string | null | undefined>) {
  return cells.map(cell => csvCell(cell ?? '')).join(',')
}
