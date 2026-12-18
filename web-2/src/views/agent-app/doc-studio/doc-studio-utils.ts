/**
 * AI 文档生成（工作台 / 创建页 / 详情页）共享的常量与工具函数。
 *
 * 页面拆分为独立路由后，列表（index.vue）、创建（create.vue）、详情（detail.vue）
 * 各自持有数据与轮询，状态映射、格式化、下载等纯函数集中在这里维护。
 */
import type { DocDocument, DocDocumentDetail } from '@/api/backend/api/docStudio'
import { message } from 'ant-design-vue'
import { docStudioApi } from '@/api/backend/api/docStudio'
import { validationMessages } from './doc-studio-state'


export { canDownloadDocument, canUseTemplate, compileStatusName, compileStatusTone, documentStageIndex, documentStageName, DOCUMENT_STAGES, hasPassedDocumentValidation, templateVersionName } from './doc-studio-state'

/** 仅实际执行中的状态轮询；资料不足是本次执行的终态，不是人工暂停。 */
export const ACTIVE_STATUS = ['queued', 'running', 'recovering']

/** 状态文案：后端状态映射到这套词 */
export const STATUS_NAMES: Record<string, string> = {
  draft: '待生成',
  queued: '生成中',
  running: '生成中',
  recovering: '生成中',
  interrupted: '生成失败',
  failed: '生成失败',
  done: '已完成',
  needs_input: '资料不足',
  validation_failed: '验收未通过',
  cancelled: '已取消',
}

/** 状态样式（ds-status 的修饰类） */
export const STATUS_TONE: Record<string, string> = {
  draft: 'needs',
  queued: 'running',
  running: 'running',
  recovering: 'running',
  interrupted: 'failed',
  failed: 'failed',
  done: 'done',
  needs_input: 'needs',
  validation_failed: 'failed',
  cancelled: 'cancelled',
}

/** 素材允许的扩展名（与后端限制保持一致） */
export const MATERIAL_EXTENSIONS = ['docx', 'pdf', 'pptx', 'xlsx', 'txt', 'md', 'png', 'jpg', 'jpeg']

export function statusTone(record: { status: string }) {
  return STATUS_TONE[record.status] ?? 'needs'
}

export function statusName(record: { status: string }) {
  return STATUS_NAMES[record.status] ?? record.status
}

export function formatTime(value?: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

export function formatSize(size: number) {
  return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** 下载：先校验最新验收状态，再打开服务端签发的产物地址（与模板中心同一套方式） */
export async function downloadDocument(record: DocDocument | DocDocumentDetail) {
  try {
    // 每次获取最新验收状态与签名地址，防止列表旧状态或已过期链接绕过门禁。
    const target = await docStudioApi.document(record.id)
    if (target.status !== 'done') {
      message.warning('文档尚未生成完成，暂不可下载')
      return
    }
    if (!target.validation) {
      message.warning('该任务没有机器验收记录，无法确认产物质量；请在详情页重新生成后再下载')
      return
    }
    if (target.validation.passed !== true) {
      const reason = validationMessages(target.validation)[0]
      message.warning(reason ? `文档验收未通过，暂不可下载：${reason}` : '文档验收未通过，暂不可下载')
      return
    }
    if (target.downloadable === false || !target.docxUrl) {
      message.warning('文档产物缺失或暂不可用，请重新生成后再下载')
      return
    }
    const anchor = document.createElement('a')
    anchor.href = target.docxUrl
    anchor.download = target.docxFileName || `${target.title}.docx`
    anchor.target = '_blank'
    anchor.click()
  }
  catch (error: any) {
    message.error(error?.message || '下载失败')
  }
}
