import type { DocDocument, DocDocumentDetail, DocTemplate, DocTemplateField, DocValidationReport } from '@/api/backend/api/docStudio'

/** 编制完成与启用是两个独立条件；没有版本标识不能提交生成。 */
export function canUseTemplate(template: Pick<DocTemplate, 'status' | 'compileStatus' | 'compiledVersionId'> | null | undefined): boolean {
  return template?.status === 'enabled' && template.compileStatus === 'ready' && !!template.compiledVersionId
}

export const COMPILE_STATUS_NAMES: Record<string, string> = {
  uncompiled: '未编制',
  compiling: '编制中',
  ready: '编制通过',
  failed: '编制失败',
}

export function compileStatusName(status: string | undefined): string {
  return status ? COMPILE_STATUS_NAMES[status] ?? status : '未编制'
}

export function compileStatusTone(status: string | undefined): string {
  return status === 'ready' ? 'done' : status === 'compiling' ? 'running' : status === 'failed' ? 'failed' : 'needs'
}

export function templateVersionName(template: { version?: number | null }): string {
  return typeof template.version === 'number' && template.version > 0 ? `v${template.version}` : '未生成版本'
}

export function editableTemplateFields(template: DocTemplate): DocTemplateField[] {
  if (template.contract?.fields)
    return template.contract.fields.map(field => ({ ...field, columns: field.columns?.map(column => ({ ...column })) }))
  return template.placeholders.map(field => ({
    key: field.key,
    label: field.label,
    kind: field.kind,
    policy: field.policy === 'manual' ? 'manual' : 'optional',
    hint: field.hint,
    columns: field.columns?.map(column => ({ ...column })),
  }))
}

export const DOCUMENT_STAGES = [
  { key: 'preparing', label: '准备输入' },
  { key: 'extracting', label: '读取素材' },
  { key: 'generating', label: '整合内容' },
  { key: 'rendering', label: '填充模板' },
  { key: 'validating', label: '验收文档' },
  { key: 'archiving', label: '归档产物' },
] as const

const STAGE_NAMES: Record<string, string> = {
  ...Object.fromEntries(DOCUMENT_STAGES.map(stage => [stage.key, stage.label])),
  queued: '等待执行',
  done: '已完成',
  failed: '执行失败',
  needs_input: '资料不足，本次执行已结束',
  validation_failed: '验收未通过',
  cancelled: '已取消',
}

export function documentStageName(stage: string | null | undefined): string {
  return stage ? STAGE_NAMES[stage] ?? stage : '等待阶段上报'
}

export function documentStageIndex(stage: string | null | undefined): number {
  return DOCUMENT_STAGES.findIndex(item => item.key === stage)
}

/** 完成状态本身不是验收证据。列表可据此提供受保护的下载入口，点击后仍读取详情。 */
export function hasPassedDocumentValidation(document: Pick<DocDocument, 'status' | 'validation'>): boolean {
  return document.status === 'done' && document.validation?.passed === true
}

export function canDownloadDocument(document: Pick<DocDocumentDetail, 'status' | 'validation' | 'docxUrl'>): boolean {
  return hasPassedDocumentValidation(document) && typeof document.docxUrl === 'string' && document.docxUrl.trim().length > 0
}

export function validationMessages(report: DocValidationReport | null | undefined): string[] {
  if (!report)
    return []
  return [
    ...report.checks.filter(check => !check.passed).map(check => check.message),
    ...report.missingFields.map(field => `缺少资料：${field}`),
    ...report.warnings,
  ].filter((value, index, values) => value && values.indexOf(value) === index)
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
  return value
}

/** 同一次请求的网络重试复用键；业务输入变化才生成新键，生成失败不会清除。 */
export function createSubmissionKeyTracker(makeKey = () => `doc-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`}`) {
  let fingerprint: string | undefined
  let key = ''
  return {
    keyFor(payload: unknown): string {
      const next = JSON.stringify(canonical(payload))
      if (next !== fingerprint) {
        fingerprint = next
        key = makeKey()
      }
      return key
    },
  }
}

// ---------------------------------------------------------------------------
// 编制异步任务：提交、分阶段状态与轮询
// ---------------------------------------------------------------------------

/** 编制交互阶段：排队 / 工具执行 / 验收失败 / 运行失败 必须分开显示。 */
export type DocCompilePhase = 'idle' | 'queued' | 'running' | 'accepted' | 'validation_failed' | 'run_failed'

export const COMPILE_PHASE_NAMES: Record<DocCompilePhase, string> = {
  idle: '未编制',
  queued: '已提交，排队等待编制引擎',
  running: '编制引擎执行中',
  accepted: '编制与自动验收通过',
  validation_failed: '编制完成但验收未通过',
  run_failed: '工作流运行失败',
}

/** 只有提交后的“等待/执行中”才需要继续轮询。 */
export function isCompileActive(phase: DocCompilePhase): boolean {
  return phase === 'queued' || phase === 'running'
}

/**
 * 从服务端快照推导编制阶段。
 *
 * 批次状态优先于 PI 运行状态：PI 显示 running 不代表工具已领取任务。
 */
export function compilePhase(template: Partial<DocTemplate> | null | undefined): DocCompilePhase {
  if (!template) return 'idle'
  if (template.compileStatus === 'ready') return 'accepted'
  if (template.compileStatus === 'compiling') {
    const stage = template.compileRun?.status ?? template.compileStage
    return stage === 'running' ? 'running' : 'queued'
  }
  if (template.compileStatus === 'failed') {
    const runStatus = template.compileRun?.runStatus ?? template.runStatus
    if (runStatus === 'failed' || runStatus === 'cancelled') return 'run_failed'
    const checks = template.compileReport?.checks ?? []
    // 提交失败、运行中止、工具异常统一使用该检查码，与“验收不通过”区分。
    if (checks.some(check => check.code === 'WORKFLOW_SUBMISSION_FAILED' && !check.passed)) return 'run_failed'
    if (!template.compileReport) return 'run_failed'
    return 'validation_failed'
  }
  return 'idle'
}

export function compilePhaseName(phase: DocCompilePhase): string {
  return COMPILE_PHASE_NAMES[phase]
}

/** 批次 / 运行标识的短展示（完整值仍可从接口读取）。 */
export function shortTaskId(id: string | null | undefined): string {
  return typeof id === 'string' && id.length > 8 ? id.slice(0, 8) : id || '—'
}

export const COMPILE_POLL_INTERVAL_MS = 2000
/** 前端最长等待；到点只停止轮询，绝不改写服务端状态。 */
export const COMPILE_POLL_TIMEOUT_MS = 10 * 60 * 1000
const COMPILE_POLL_MAX_ERRORS = 5

export interface CompilePoller {
  stop: () => void
}

/**
 * 轮询模板详情直到编制离开 queued/running。
 *
 * - 超时只调用 onTimeout，不产生“编制失败”的业务语义；
 * - 连续读取失败达到上限后停止并交由 onError 提示；
 * - 组件关闭/卸载时调用 stop()。
 */
export function pollTemplateCompile(options: {
  fetch: () => Promise<DocTemplate>
  onUpdate: (template: DocTemplate) => void
  onTimeout?: () => void
  onError?: (message: string) => void
  intervalMs?: number
  timeoutMs?: number
}): CompilePoller {
  const interval = options.intervalMs ?? COMPILE_POLL_INTERVAL_MS
  const timeout = options.timeoutMs ?? COMPILE_POLL_TIMEOUT_MS
  const startedAt = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let failures = 0

  const stop = () => {
    stopped = true
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const tick = async () => {
    if (stopped) return
    try {
      const template = await options.fetch()
      if (stopped) return
      failures = 0
      options.onUpdate(template)
      if (!isCompileActive(compilePhase(template))) {
        stop()
        return
      }
    }
    catch (error: any) {
      if (stopped) return
      failures += 1
      if (failures >= COMPILE_POLL_MAX_ERRORS) {
        stop()
        options.onError?.(error?.message || '读取编制状态失败')
        return
      }
    }
    if (Date.now() - startedAt >= timeout) {
      stop()
      options.onTimeout?.()
      return
    }
    timer = setTimeout(tick, interval)
  }

  timer = setTimeout(tick, interval)
  return { stop }
}
