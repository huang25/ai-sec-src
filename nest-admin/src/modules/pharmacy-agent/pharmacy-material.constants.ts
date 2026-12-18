/** 资料可上传格式（R-01），上传与预览共用同一份清单 */
export const MATERIAL_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx', '.xls', '.xlsx'])

/** 单文件上限 20 MB（R-02） */
export const MATERIAL_MAX_BYTES = 20 * 1024 * 1024

/** 一次上传与一次批量操作的文件数上限 */
export const MATERIAL_MAX_FILES = 20
export const MATERIAL_MAX_BATCH = 50

/** 单次 ZIP 打包的总字节上限，超过时要求分批下载 */
export const MATERIAL_ZIP_MAX_BYTES = 200 * 1024 * 1024

/** 固定分类（R-06），空字符串表示未分类 */
export const MATERIAL_CATEGORIES = ['企业资质', '产品资质', '检验报告', '说明书与包装', '其他'] as const

/** 系统内部分类：PDF 原文逐页渲染图。不入上传分类清单与筛选下拉，资料列表默认排除 */
export const MATERIAL_PAGE_CATEGORY = '原文页面图'

/** 可在线预览的格式（FR-MAT-08） */
export const MATERIAL_PREVIEW_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png'])

const MATERIAL_MIMES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

export function materialMimeOf(extension: string): string {
  return MATERIAL_MIMES[extension] ?? 'application/octet-stream'
}

/**
 * 按文件头校验内容，不能只信扩展名（6.3）。
 * 只做格式归类的强校验：PDF / JPEG / PNG / OOXML(zip) / OLE(doc,xls)。
 */
export function sniffMaterialContent(buffer: Buffer, extension: string): boolean {
  if (buffer.length < 4)
    return false
  switch (extension) {
    case '.pdf':
      return buffer.subarray(0, 5).toString('latin1') === '%PDF-'
    case '.jpg':
    case '.jpeg':
      return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF
    case '.png':
      return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47
    case '.docx':
    case '.xlsx':
      return buffer[0] === 0x50 && buffer[1] === 0x4B
    case '.doc':
    case '.xls':
      return buffer[0] === 0xD0 && buffer[1] === 0xCF && buffer[2] === 0x11 && buffer[3] === 0xE0
    default:
      return false
  }
}

export function isMaterialCategory(value: string): boolean {
  return (MATERIAL_CATEGORIES as readonly string[]).includes(value)
}
