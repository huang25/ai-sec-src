import { request } from '@/utils/request'
import type { PiRecoveryView } from './piWorkflow'

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

/** 任务状态 */
export type TeachingTaskStatus =
  | 'awaiting_review'
  | 'queued'
  | 'running'
  | 'interrupted'
  | 'recovering'
  | 'done'
  | 'failed'

/** 转写状态 */
export type TranscriptionStatus = 'queued' | 'running' | 'done' | 'failed'

/** 视频抽帧元数据条目（图片本体在 MinIO） */
export interface TeachingFrameMeta {
  file: string
  timestamp: string
  timestampSec: number
  selectionReason: string
  objectKey: string
}

/** 评测规则 */
export interface TeachingRule {
  id: string
  name: string
  weights?: number[]
  sections?: string[]
  mode?: 'system' | 'text'
  dimensions?: Array<{
    name: string
    indicators: Array<{ name: string, score: number }>
  }>
  text?: string
  custom?: boolean
  /** 内置规则标记（内置不可编辑/删除） */
  isBuiltin?: boolean
  /** 内置规则英文标识（record/observation/summary） */
  code?: string
  /** 规则状态：draft 草稿 / published 已发布（缺省视为 published） */
  status?: 'draft' | 'published'
}

/** 操作日志条目 */
export interface TeachingOperationLog {
  id: number
  type: string
  createdBy: number
  actorName: string
  result: 'success' | 'failed'
  scope: 'course' | 'rule'
  name: string
  targetId: string | null
  targets: Array<{ id: number | string, name: string }>
  detail: string | null
  createdAt: string
  updatedAt: string
}

/** 操作日志分页 */
export interface TeachingOperationLogPage {
  items: TeachingOperationLog[]
  total: number
  page: number
  pageSize: number
}

/** 任务记录（列表项） */
export interface TeachingTaskRecord {
  recovery?: PiRecoveryView | null
  id: number
  runId: string | null
  title: string
  course: string
  teacher: string
  subject: string
  stage: string
  grade: string
  classroom: string
  teachingDate: string | null
  mediaType: string
  fileName: string
  fileSize: string
  duration: string
  templateId: string
  ruleSnapshot: Record<string, unknown> | null
  transcriptionStatus: TranscriptionStatus
  /** 转写全文 txt 的 MinIO 对象键（转录工具层上传，懒回填时回写） */
  transcriptTxtKey: string | null
  /** 视频抽帧元数据数组 */
  frames: TeachingFrameMeta[]
  status: TeachingTaskStatus
  error: string | null
  /** 评测报告单结果（含 unifiedReport），重跑覆盖 */
  report: Record<string, unknown> | null
  awaitingReview: boolean
  createdBy: number
  createdAt: string
  updatedAt: string
}

/** 任务详情（含 report + 媒体 URL） */
export interface TeachingTaskDetail extends TeachingTaskRecord {
  resourceId: string | null
  objectKey: string | null
  result: Record<string, unknown> | null
  mediaUrl: string | null
}

/** 任务分页 */
export interface TeachingTaskPage {
  items: TeachingTaskRecord[]
  total: number
  page: number
  pageSize: number
}

/** 工作台摘要 */
export interface TeachingSummary {
  totalTasks: number
  doneTasks: number
  totalDuration: number
}

/** 导出报告响应（单结果模式，无版本号） */
export interface TeachingExportResult {
  taskId: number
  content: Record<string, unknown>
  taskInfo: {
    title: string
    course: string
    teacher: string
    subject: string
    teachingDate: string | null
    mediaType: string
    templateId: string
  }
}

// ---------------------------------------------------------------------------
// 权限常量
// ---------------------------------------------------------------------------

export const TEACHING_PERMISSIONS = {
  list: 'agent-app:teaching:list',
  submit: 'agent-app:teaching:submit',
} as const

/** 与后端一致的单文件上限 */
export const TEACHING_MAX_BYTES = 500 * 1024 * 1024

// ---------------------------------------------------------------------------
// API 对象
// ---------------------------------------------------------------------------

export const teachingAgentApi = {
  /** 第一步：上传课堂音视频文件，返回 objectKey（与任务提交解耦，避免长链路超时） */
  uploadMedia(file: Blob, fileName: string) {
    const form = new FormData()
    form.append('file', file, fileName)
    return request<{ objectKey: string, fileName: string, mediaType: 'video' | 'audio', fileSize: string, size: number }>('/api/teaching-agent/media', {
      method: 'POST',
      data: form,
      timeout: 120000,
    })
  },

  /** 第二步：创建测评任务（JSON body + objectKey；幂等键由前端生成） */
  submit(
    objectKey: string,
    fileName: string,
    meta: {
      idempotencyKey: string
      course: string
      teacher: string
      subject: string
      stage?: string
      grade?: string
      classroom?: string
      teachingDate?: string
      templateId?: string
      ruleSnapshot?: Record<string, unknown>
      requiresReview?: boolean
      /** 视频总时长 HH:MM:SS（前端从 video 元素读到时传入；后端存入 duration 字段） */
      duration?: string
    },
  ) {
    return request<{ id: number, runId: string, status: string }>('/api/teaching-agent/tasks', {
      method: 'POST',
      data: {
        object_key: objectKey,
        file_name: fileName,
        idempotency_key: meta.idempotencyKey,
        course: meta.course,
        teacher: meta.teacher,
        subject: meta.subject,
        stage: meta.stage,
        grade: meta.grade,
        classroom: meta.classroom,
        teaching_date: meta.teachingDate,
        template_id: meta.templateId,
        rule_snapshot: meta.ruleSnapshot,
        requires_review: meta.requiresReview,
        duration: meta.duration,
      },
      timeout: 60000,
    })
  },

  /** 任务列表（分页+筛选） */
  list(params: {
    page?: number
    pageSize?: number
    query?: string
    teacher?: string
    status?: TeachingTaskStatus
    stage?: string
    grade?: string
    subject?: string
    start?: string
    end?: string
  } = {}) {
    return request<TeachingTaskPage>('/api/teaching-agent/tasks', {
      method: 'GET',
      params,
    })
  },

  /** 任务详情 */
  detail(id: number) {
    return request<TeachingTaskDetail>(`/api/teaching-agent/tasks/${id}`, { method: 'GET' })
  },

  /** 编辑任务信息 */
  update(id: number, data: {
    title?: string
    course?: string
    teacher?: string
    subject?: string
    stage?: string
    grade?: string
    classroom?: string
    teaching_date?: string
    /** 视频时长 HH:MM:SS（仅当后端 duration 为「待解析」时可补录） */
    duration?: string
    /** 变更评测规则（仅待评测/失败状态可传；后端从已发布规则库重新生成快照） */
    template_id?: string
  }) {
    return request<{ id: number }>(`/api/teaching-agent/tasks/${id}`, {
      method: 'PATCH',
      data,
    })
  },

  /** 删除任务 */
  remove(id: number) {
    return request<{ id: number }>(`/api/teaching-agent/tasks/${id}`, {
      method: 'DELETE',
    })
  },

  /** 启动测评（管理员审核后启动） */
  start(id: number) {
    return request<{ id: number, status: string }>(`/api/teaching-agent/tasks/${id}/start`, {
      method: 'POST',
      data: {},
    })
  },

  /** 批量启动测评（一次启动多门待评测课程，后端仅写一条批量测评日志） */
  batchStart(ids: number[]) {
    return request<{ requested: number, started: number, failed: Array<{ id: number, name: string, reason: string }> }>('/api/teaching-agent/tasks/batch-start', {
      method: 'POST',
      data: { ids },
    })
  },

  /** 重试失败任务 */
  resume(id: number, requestId: string) {
    return request<{ id: number, runId: string, status: TeachingTaskStatus }>(`/api/teaching-agent/tasks/${id}/resume`, {
      method: 'POST', data: { request_id: requestId },
    })
  },
  retryDelivery(id: number, requestId: string) {
    return request(`/api/teaching-agent/tasks/${id}/retry-delivery`, { method: 'POST', data: { request_id: requestId } })
  },
  retry(id: number) {
    return request<{ id: number, status: string }>(`/api/teaching-agent/tasks/${id}/retry`, {
      method: 'POST',
    })
  },

  /** 评测规则列表（内置 + 自定义）；publishedOnly=true 仅返回已发布（新建任务选择器用） */
  rules(publishedOnly = false) {
    return request<TeachingRule[]>('/api/teaching-agent/rules', {
      method: 'GET',
      params: publishedOnly ? { publishedOnly: true } : undefined,
    })
  },

  /** 新增自定义评测规则（status=draft 保存草稿，跳过强校验；缺省发布） */
  createRule(data: {
    name: string
    mode: 'system' | 'text'
    status?: 'draft' | 'published'
    dimensions?: Array<{
      name: string
      indicators: Array<{ name: string, score: number }>
    }>
    text?: string
  }) {
    return request<{ id: string, name: string, status?: 'draft' | 'published' }>('/api/teaching-agent/rules', {
      method: 'POST',
      data,
    })
  },

  /** 更新自定义评测规则（status=draft 保存草稿 / published 发布） */
  updateRule(id: string, data: {
    name: string
    mode: 'system' | 'text'
    status?: 'draft' | 'published'
    dimensions?: Array<{
      name: string
      indicators: Array<{ name: string, score: number }>
    }>
    text?: string
  }) {
    return request<{ id: string, name: string, status?: 'draft' | 'published' }>(`/api/teaching-agent/rules/${id}`, {
      method: 'PATCH',
      data,
    })
  },

  /** 删除自定义评测规则 */
  deleteRule(id: string) {
    return request<{ id: string }>(`/api/teaching-agent/rules/${id}`, {
      method: 'DELETE',
    })
  },

  /** 操作日志列表（仅管理员） */
  operationLogs(params: {
    page?: number
    pageSize?: number
    query?: string
    type?: string
    result?: 'success' | 'failed'
    start?: string
    end?: string
  } = {}) {
    return request<TeachingOperationLogPage>('/api/teaching-agent/operation-logs', {
      method: 'GET',
      params,
    })
  },

  /** 导出报告（返回报告数据，前端构造文件） */
  export(id: number, params: {
    format?: 'html' | 'docx' | 'pdf'
  } = {}) {
    return request<TeachingExportResult>(`/api/teaching-agent/tasks/${id}/export`, {
      method: 'GET',
      params,
    })
  },

  /** 兜底探测视频总时长（不依赖 PI 产物体系，后端直接解析 MinIO 中的 MP4/MOV/WebM 容器元数据） */
  probeDuration(objectKey: string) {
    return request<{ duration: string, seconds: number } | null>('/api/teaching-agent/media/probe-duration', {
      method: 'POST',
      data: { object_key: objectKey },
    })
  },

  /** 工作台摘要统计 */
  summary() {
    return request<TeachingSummary>('/api/teaching-agent/summary', { method: 'GET' })
  },
}

/**
 * 过程流直接复用 piWorkflowApi.stream（/api/pi-workflows/runs/:id/stream），
 * 事件语义与「PI 工作流」页面一致，渲染复用 piEventRows。
 */
export { piWorkflowApi as teachingRunStream } from './piWorkflow'
