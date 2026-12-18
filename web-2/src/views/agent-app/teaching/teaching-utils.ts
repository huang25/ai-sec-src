export interface TaskLike {
  id: number | string
  status: string
  title?: string
  course?: string
  teacher?: string
  teachingDate?: string | null
  stage?: string
  grade?: string
  subject?: string
  mediaType?: string
  duration?: string
  report?: unknown
  /** 评测规则 ID（上传时固化；编辑任务时可变更） */
  templateId?: string
  /** 评测规则快照 */
  ruleSnapshot?: Record<string, unknown> | null
  /** 是否处于待评测状态 */
  awaitingReview?: boolean
}

export const teachingStateLabels: Record<string, string> = {
  awaiting_review: '待测评', queued: '排队中', running: '测评中',
  interrupted: '已中断', recovering: '恢复中', done: '已完成', failed: '失败',
}

/** 课程状态由后端统一判定，转写子状态不能覆盖测评状态。 */
export function teachingTaskStatus(task: { status: string, awaitingReview?: boolean }): string {
  return task.status === 'queued' && task.awaitingReview ? 'awaiting_review' : task.status
}

export function hasProcessed(task: { status: string }): boolean {
  return ['done', 'failed'].includes(task.status)
}

export function hasGeneratedReport(task: { report?: unknown } | null | undefined): boolean {
  if (!task?.report || typeof task.report !== 'object') return false
  const report = (task.report as { unifiedReport?: { dimensions?: unknown } }).unifiedReport
  return !!report && Array.isArray(report.dimensions)
}

export function taskInformation(task: TaskLike): Record<string, string> {
  return Object.fromEntries(
    ['title', 'course', 'teacher', 'teachingDate', 'stage', 'grade', 'subject', 'duration'].map(key => [
      key,
      (task as unknown as Record<string, unknown>)[key] as string || (key === 'title' ? task.course : '') || '',
    ]),
  )
}

/** duration 尚未自动识别（创建时默认值），允许手动补录；有自动值/已补录后不可再改 */
export function durationPending(task: TaskLike): boolean {
  return task.duration === '待解析'
}

export function originalMediaLabel(task: TaskLike): string {
  return task.mediaType === 'video' ? '原视频' : '原音频'
}
