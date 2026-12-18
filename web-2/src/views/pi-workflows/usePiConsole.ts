import type { PiArtifact, PiDefinition, PiEvent, PiFile, PiRun, PiSubmission, PiWorkflow, PiWorkflowApi } from '@/api/backend/api/piWorkflow'
import { computed, onScopeDispose, reactive, watch } from 'vue'
import { modelList } from '@/api/backend/api/gateway'
import { piCatalogApi, type PiCapabilities } from '@/api/backend/api/piCatalog'
import { mergePiEvents, PiStreamError, piWorkflowApi, savePiArtifact } from '@/api/backend/api/piWorkflow'
import { createUuid } from '@/utils/uuid'

export const PI_PERMISSIONS = { view: 'pi-workflow:view', run: 'pi-workflow:run', manage: 'pi-workflow:manage', manageRuns: 'pi-workflow:run:manage' } as const
/**
 * 内置工具白名单。与运行时注册表一致；report_result 是运行管道，不出现在可选项里。
 * 真实可选能力以 GET /api/pi-catalog/capabilities 为准，这里只作为加载失败时的保底。
 */
export const PI_TOOLS = ['read', 'write', 'edit', 'bash']
/** 容器内可访问路径由平台固定，界面上不提供配置 */
export const PI_WORKSPACE_PATHS = ['/workspace', '/workspace/out']
export const isActivePiRun = (run?: PiRun) => !!run && ['queued', 'running', 'recovering'].includes(run.status)
export function newPiPublishForm() {
  return { name: '', description: '', model: '', prompt: '', tools: ['read'], skills: [] as string[], mcpServers: [] as { server: string }[], externalSystems: [] as { system: string, actions: string[], all?: boolean, writeConfirm: boolean }[], memoryMb: 512, cpus: 1, timeoutSec: 600, exportOutput: false }
}
/**
 * 发布表单字段校验。
 *
 * 返回「字段 key → 提示」，由页面把提示显示在对应表单项下方；
 * 字段 key 与发布弹窗的 a-form-item 一一对应。
 */
export function validatePiPublishForm(form: ReturnType<typeof newPiPublishForm>) {
  const errors: Record<string, string> = {}
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(form.name)) {
    errors.name = '工作流标识需为 1–80 位字母、数字、下划线或短横线'
  }
  if (!form.description.trim()) {
    errors.description = '请填写说明'
  }
  else if (form.description.length > 240) {
    errors.description = '说明不能超过 240 个字符'
  }
  if (!/^(ollama|newapi)\/.{1,150}$/.test(form.model)) {
    errors.model = '请从模型目录选择模型，引用需使用 ollama/ 或 newapi/ 前缀'
  }
  if (!form.prompt.trim()) {
    errors.prompt = '请填写系统提示词'
  }
  else if (form.prompt.length > 12000) {
    errors.prompt = '系统提示词不能超过 12000 个字符'
  }
  const invalidTools = form.tools.filter(tool => !PI_TOOLS.includes(tool))
  if (invalidTools.length > 0) {
    errors.tools = `内置工具不在允许范围内：${invalidTools.join('、')}`
  }
  if (!Number.isInteger(form.memoryMb) || form.memoryMb < 128 || form.memoryMb > 4096) {
    errors.memoryMb = '内存需为 128–4096 MB 之间的整数'
  }
  if (!Number.isFinite(form.cpus) || form.cpus < 0.1 || form.cpus > 4) {
    errors.cpus = 'CPU 需为 0.1–4 之间的数字'
  }
  if (!Number.isInteger(form.timeoutSec) || form.timeoutSec < 10 || form.timeoutSec > 3600) {
    errors.timeoutSec = '超时需为 10–3600 秒之间的整数'
  }
  return errors
}
export function piPublishPayload(form: ReturnType<typeof newPiPublishForm>) {
  const errors = validatePiPublishForm(form)
  const firstError = Object.values(errors)[0]
  if (firstError) {
    throw new Error(firstError)
  }
  const definition: PiDefinition = {
    description: form.description,
    model: form.model,
    systemPrompt: form.prompt,
    tools: [...form.tools],
    allowedPaths: [...PI_WORKSPACE_PATHS],
    skills: [...form.skills],
    mcpServers: form.mcpServers.map(ref => ({ server: ref.server })),
    externalSystems: form.externalSystems.map(ref => (ref.all
      ? { system: ref.system, all: true }
      : { system: ref.system, actions: [...ref.actions], writeConfirm: ref.writeConfirm })),
    mounts: [],
    sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: form.memoryMb, cpus: form.cpus, timeoutSec: form.timeoutSec },
    allowOutputExport: form.exportOutput,
  }
  return { name: form.name, description: form.description, definition }
}
export function piErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : '服务请求失败，请稍后重试'
  if (/paused|allowlist|rollout|not enabled for this user/i.test(message)) {
    return '新任务准入已暂停或当前用户未获试点授权；仍可查看历史和取消活动任务。'
  }
  if (/401|1101|1105|token.*expired|登录.*过期/i.test(message)) {
    return '登录已过期，请重新登录后继续操作。'
  }
  // 模型策略错误有明确原因，不能被下面的“服务不可用 / 记录不存在”兜底吞掉
  if (/runtime model|model quota|model is not authorized/i.test(message)) {
    return '当前模型未启用、未获授权或平台配额不足，请联系管理员检查模型配置。'
  }
  if (/run not found|workflow not found|not found|403|404|permission|无.*权限/i.test(message)) {
    return '记录不存在或当前账号无权访问。'
  }
  if (/queue|worker|service unavailable|503/i.test(message)) {
    return '运行服务暂不可用；请保留当前任务，稍后刷新进度或取消。'
  }
  return message
}
export function piEventSummary(event: PiEvent) {
  const fields = ['status', 'text', 'message', 'kind', 'role', 'tool', 'toolName', 'toolCallId', 'decision', 'phase', 'model', 'workflowVersion', 'userId', 'succeeded', 'isError', 'code', 'category', 'durationMs', 'outputClipped', 'truncated']
  return fields.flatMap((field) => {
    const value = event.payload[field]
    return ['string', 'number', 'boolean'].includes(typeof value) ? [`${field}: ${String(value).slice(0, 12000)}`] : []
  }).join('\n')
}
export interface PiEventRow {
  id: number
  type: string
  tone: 'blue' | 'green' | 'red' | 'gray'
  label: string
  detail: string
  createdAt?: string
  /** 一次工具调用的入参（脱敏后 JSON）、结果正文与 pi 的截断标记 */
  input?: string
  output?: string
  outputClipped?: boolean
  truncated?: boolean
  isError?: boolean
  toolCallId?: string
  durationMs?: number
  /** 报错节点的结构化错误，独立于结果正文，不受结果截断影响 */
  code?: string
  category?: string
  errorMessage?: string
  errorDetail?: string
  errorStack?: string
  failingNodeId?: string
}
export interface PiFailure {
  code: string
  category: string
  message: string
  detail: string
  stack: string
  failingNodeId: string
}
const PI_EVENT_LABELS: Record<string, string> = {
  queued: '任务排队',
  started: '开始执行',
  running: '执行中',
  authorization: '授权决策',
  session_started: '会话开始',
  session_finished: '会话结束',
  execution_snapshot: '执行快照',
  execution_error: '执行错误',
  cancel_requested: '已请求取消',
  artifact_saved: '产物已保存',
  completed: '任务完成',
  succeeded: '任务成功',
  failed: '任务失败',
  cancelled: '任务取消',
}
function payloadText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
/** 去重比较用：忽略空白与换行，避免流式输出与回放消息因排版差异被当成两条。 */
function normalizeText(text: string): string {
  return text.replace(/\s+/g, '').trim()
}
function payloadObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}
function payloadDisplay(value: unknown): string {
  if (value === undefined || value === null) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  try {
    return JSON.stringify(value) ?? ''
  }
  catch {
    return String(value)
  }
}
/** 终态错误汇总：优先取终态事件的结构化 errorDetail，旧数据退回字符串 error / message。 */
export function piFailure(events: readonly PiEvent[]): PiFailure | undefined {
  const reversed = [...events].reverse()
  const terminal = reversed.find(event => ['failed', 'cancelled', 'succeeded'].includes(event.type))
    ?? reversed.find(event => event.type === 'execution_error')
  if (!terminal) {
    return undefined
  }
  const payload = terminal.payload
  const detail = payloadObject(payload.errorDetail) ?? payloadObject(payload.error) ?? payload
  const message = payloadText(detail.message) || payloadText(payload.error) || payloadText(payload.message)
  if (!message) {
    return undefined
  }
  return {
    code: payloadText(detail.code) || payloadText(payload.code) || 'RUNTIME_FAILED',
    category: payloadText(detail.category) || 'internal',
    message,
    detail: payloadDisplay(detail.detail),
    stack: payloadText(detail.stack),
    failingNodeId: payloadText(payload.failingNodeId),
  }
}
/** 兼容两种历史结构：run.result 直接是报告对象，或旧版多包一层 { result: 报告对象 }。 */
export function piResultSummary(result: unknown): string {
  if (!result || typeof result !== 'object') {
    return ''
  }
  const record = result as Record<string, unknown>
  if (typeof record.summary === 'string' && record.summary.trim() !== '') {
    return record.summary
  }
  const nested = record.result
  if (nested && typeof nested === 'object') {
    const summary = (nested as Record<string, unknown>).summary
    if (typeof summary === 'string') {
      return summary
    }
  }
  return ''
}
/**
 * 把原始事件流整理成人类可读的行：
 * - 工具开始/结束按 toolCallId 合并为一行，并附带耗时与成败；
 * - 连续的 assistant_progress（replace 语义）只保留最新文本；
 * - 空进度、空会话消息、重复的工具调用消息不渲染；
 * - 只展示脱敏后的摘要字段，不展示工具参数。
 */
export function piEventRows(events: readonly PiEvent[], options: { task?: string } = {}): PiEventRow[] {
  const startedCalls = new Set<string>()
  const completedCalls = new Map<string, PiEvent>()
  // 会话结束时 runner 会把历史消息回放成 session_message：
  // 与已展示的流式输出重复时跳过，任务输入也不再重复成一条用户消息。
  const seenAssistant = new Set<string>()
  const taskText = normalizeText(options.task ?? '')
  for (const event of events) {
    const callId = payloadText(event.payload.toolCallId)
    if (!callId) {
      continue
    }
    if (event.type === 'tool_started') {
      startedCalls.add(callId)
    }
    else if (event.type === 'tool_completed') {
      completedCalls.set(callId, event)
    }
  }
  const rows: PiEventRow[] = []
  let lastRowType = ''
  let lastRowIndex = -1
  let lastConversation = ''
  for (const event of events) {
    const payload = event.payload
    const base = { id: event.id, createdAt: event.createdAt, type: event.type }
    if (event.type === 'assistant_progress') {
      const text = payloadText(payload.text).trim()
      if (!text) {
        continue
      }
      seenAssistant.add(normalizeText(text))
      const conversation = payloadText(payload.conversationId)
      if (lastRowType === 'assistant_progress' && lastConversation === conversation && lastRowIndex >= 0) {
        rows[lastRowIndex] = { ...rows[lastRowIndex], id: event.id, detail: text, createdAt: event.createdAt }
      }
      else {
        rows.push({ ...base, tone: 'gray', label: '助手输出', detail: text })
        lastRowIndex = rows.length - 1
        lastConversation = conversation
      }
      lastRowType = 'assistant_progress'
      continue
    }
    switch (event.type) {
      case 'queued':
        rows.push({ ...base, tone: 'gray', label: '任务排队', detail: '等待 Runtime worker 接单' })
        break
      case 'started':
      case 'running':
        rows.push({ ...base, tone: 'blue', label: PI_EVENT_LABELS[event.type], detail: 'Runtime 已开始执行' })
        break
      case 'authorization': {
        const allowed = payload.decision === 'allow'
        const phase = payload.phase === 'submission' ? '提交阶段' : payload.phase === 'execution' ? '执行阶段' : ''
        const version = typeof payload.workflowVersion === 'number' ? `工作流 v${payload.workflowVersion}` : ''
        const model = payloadText(payload.model)
        rows.push({
          ...base,
          tone: allowed ? 'green' : 'red',
          label: allowed ? '授权通过' : '授权拒绝',
          detail: [phase, version, model].filter(Boolean).join(' · '),
        })
        break
      }
      case 'session_started':
        rows.push({ ...base, tone: 'gray', label: '会话开始', detail: '' })
        break
      case 'session_finished':
        rows.push({ ...base, tone: 'gray', label: '会话结束', detail: `状态：${payloadText(payload.status) || 'done'}` })
        break
      case 'session_message': {
        const text = payloadText(payload.text).trim()
        if (!text) {
          break
        }
        const role = payloadText(payload.role)
        const normalized = normalizeText(text)
        // 运行结束时回放的历史助手消息，内容已由流式输出展示过。
        if (role === 'assistant' && seenAssistant.has(normalized)) {
          break
        }
        // 用户输入已在运行详情的「输入」里，不再重复成一条消息。
        if (role === 'user' && taskText !== '' && normalized === taskText) {
          break
        }
        if (role === 'assistant') {
          seenAssistant.add(normalized)
        }
        rows.push({ ...base, tone: 'gray', label: role === 'user' ? '用户消息' : '助手消息', detail: text })
        break
      }
      case 'tool_started': {
        const callId = payloadText(payload.toolCallId)
        const finished = completedCalls.get(callId)
        const done = finished?.payload ?? {}
        const error = payloadObject(done.error)
        const failed = done.isError === true
        const tool = payloadText(payload.tool) || '工具'
        const measured = finished && event.createdAt && finished.createdAt
          ? Date.parse(finished.createdAt) - Date.parse(event.createdAt)
          : undefined
        const durationMs = typeof done.durationMs === 'number'
          ? done.durationMs
          : (typeof measured === 'number' && Number.isFinite(measured) && measured >= 0 ? measured : undefined)
        rows.push({
          ...base,
          tone: failed ? 'red' : 'blue',
          label: `调用工具 ${tool}`,
          detail: finished ? (failed ? '失败' : '完成') : '执行中',
          input: payloadDisplay(payload.args ?? payload.argumentKeys),
          output: payloadText(done.output),
          outputClipped: done.outputClipped === true,
          truncated: done.truncated === true,
          isError: failed,
          toolCallId: callId,
          ...(durationMs !== undefined ? { durationMs } : {}),
          code: payloadText(done.code) || payloadText(error?.code),
          category: payloadText(error?.category),
          errorMessage: payloadText(error?.message),
          errorDetail: payloadDisplay(error?.detail),
          errorStack: payloadText(error?.stack),
        })
        break
      }
      case 'tool_completed': {
        const callId = payloadText(payload.toolCallId)
        if (callId && startedCalls.has(callId)) {
          break
        }
        const tool = payloadText(payload.tool) || '工具'
        const failed = payload.isError === true
        const error = payloadObject(payload.error)
        rows.push({
          ...base,
          tone: failed ? 'red' : 'gray',
          label: `工具 ${tool} ${failed ? '失败' : '完成'}`,
          detail: payloadText(payload.code) || '',
          output: payloadText(payload.output),
          outputClipped: payload.outputClipped === true,
          truncated: payload.truncated === true,
          isError: failed,
          toolCallId: callId,
          code: payloadText(payload.code) || payloadText(error?.code),
          category: payloadText(error?.category),
          errorMessage: payloadText(error?.message),
          errorDetail: payloadDisplay(error?.detail),
          errorStack: payloadText(error?.stack),
        })
        break
      }
      case 'execution_snapshot': {
        const entries = typeof payload.entryCount === 'number' ? payload.entryCount : 0
        const tools = typeof payload.toolCount === 'number' ? payload.toolCount : 0
        rows.push({ ...base, tone: 'gray', label: '执行快照', detail: `${entries} 条记录 · ${tools} 个工具` })
        break
      }
      case 'execution_error':
        rows.push({
          ...base,
          tone: 'red',
          label: '执行错误',
          detail: [payloadText(payload.code), payloadText(payload.message) || piEventSummary(event)].filter(Boolean).join(' · '),
          code: payloadText(payload.code),
          category: payloadText(payload.category),
          errorMessage: payloadText(payload.message),
          errorStack: payloadText(payload.stack),
        })
        break
      case 'cancel_requested':
        rows.push({ ...base, tone: 'red', label: '已请求取消', detail: '等待 Runtime 在安全检查点停止' })
        break
      // 工具调用结果已由 tool_started/tool_completed 行展示，旧审计事件不再重复占一行。
      case 'tool_proxy':
        break
      case 'artifact_saved': {
        const size = typeof payload.size === 'number' ? payload.size : 0
        rows.push({ ...base, tone: 'green', label: '产物已保存', detail: `${payloadText(payload.path)} · ${size} 字节` })
        break
      }
      case 'succeeded':
      case 'completed': {
        rows.push({ ...base, tone: 'green', label: PI_EVENT_LABELS[event.type], detail: piResultSummary(payload.result) })
        break
      }
      case 'failed': {
        const detail = payloadObject(payload.errorDetail) ?? payloadObject(payload.error)
        rows.push({
          ...base,
          tone: 'red',
          label: '任务失败',
          detail: payloadText(detail?.message) || payloadText(payload.error) || '运行失败',
          code: payloadText(detail?.code),
          category: payloadText(detail?.category),
          errorMessage: payloadText(detail?.message) || payloadText(payload.error),
          errorDetail: payloadDisplay(detail?.detail),
          errorStack: payloadText(detail?.stack),
          failingNodeId: payloadText(payload.failingNodeId),
        })
        break
      }
      case 'cancelled':
        rows.push({
          ...base,
          tone: 'gray',
          label: '任务取消',
          detail: payloadText(payloadObject(payload.errorDetail)?.message) || payloadText(payload.error) || '任务已取消',
        })
        break
      default:
        rows.push({ ...base, tone: 'blue', label: PI_EVENT_LABELS[event.type] || event.type, detail: piEventSummary(event) })
    }
    lastRowType = event.type
    lastRowIndex = rows.length - 1
  }
  return rows
}
export function usePiConsole(access: {
  has: (permission: string) => boolean
  userId: () => number | undefined
}, api: PiWorkflowApi = piWorkflowApi) {
  const state = reactive({
    workflows: [] as PiWorkflow[],
    models: [] as API.GwModel[],
    modelsLoading: false,
    capabilities: { builtinTools: [], skills: [], mcpServers: [], externalSystems: [] } as PiCapabilities,
    /** 能力目录拉取失败：区分「真的没有」与「接口挂了」 */
    capabilitiesFailed: false,
    runs: [] as PiRun[],
    loading: false,
    detailLoading: false,
    saving: false,
    fileLoading: false,
    error: '',
    /** 发布表单字段错误 */
    publishErrors: {} as Record<string, string>,
    /** 提交任务表单字段错误 */
    submitErrors: {} as Record<string, string>,
    /** 网盘文件浏览错误 */
    fileError: '',
    detailError: '',
    streamStatus: '',
    notice: '',
    tab: 'workflows',
    page: 1,
    pageSize: 10,
    total: 0,
    workflowPage: 1,
    workflowPageSize: 10,
    workflowTotal: 0,
    selectedWorkflowSnapshot: undefined as PiWorkflow | undefined,
    publishOpen: false,
    publishForm: newPiPublishForm(),
    submitOpen: false,
    workflowName: '',
    task: '',
    resourceKeys: [] as string[],
    resourceInput: '',
    exportOutput: false,
    fileOpen: false,
    filePath: '',
    fileMarker: '',
    files: [] as PiFile[],
    detailOpen: false,
    activeRun: undefined as PiRun | undefined,
    events: [] as PiEvent[],
    artifacts: [] as PiArtifact[],
    eventsMore: false,
    writing: [] as string[],
    writebackResults: {} as Record<string, string>,
  })
  const canManageRuns = computed(() => access.has(PI_PERMISSIONS.manageRuns))
  const canView = computed(() => access.has(PI_PERMISSIONS.view) || canManageRuns.value)
  const canRun = computed(() => canView.value && (access.has(PI_PERMISSIONS.run) || canManageRuns.value))
  const canManage = computed(() => canView.value && access.has(PI_PERMISSIONS.manage))
  const canAccessRun = (run: PiRun) => run.userId === access.userId() || canManageRuns.value
  const canResume = canRun
  const canManageRecovery = canRun
  const resumeRequests = new Map<string, string>()
  const selectedWorkflow = computed(() => {
    const current = state.workflows.find(item => item.name === state.workflowName)
    if (current)
      return current
    // 翻页后当前页可能不含已选工作流，用提交时保存的快照兜底。
    return state.selectedWorkflowSnapshot?.name === state.workflowName ? state.selectedWorkflowSnapshot : undefined
  })
  // 用户改表单后重新校验，避免已经改对了提示还挂着
  watch(() => state.publishForm, () => {
    if (Object.keys(state.publishErrors).length > 0) {
      state.publishErrors = validatePiPublishForm(state.publishForm)
    }
  }, { deep: true })
  watch(() => [state.workflowName, state.task], () => {
    if (Object.keys(state.submitErrors).length > 0) {
      state.submitErrors = submitFormErrors()
    }
  })
  const canCancel = (run: PiRun) => canRun.value && (isActivePiRun(run) || run.status === 'interrupted') && canAccessRun(run)
  const canWriteback = computed(() => canRun.value && state.activeRun?.status === 'succeeded'
    && canAccessRun(state.activeRun) && state.activeRun.authorizationSnapshot?.allowOutputExport === true)
  let scopeVersion = 0
  let detailVersion = 0
  let disposed = false
  let controller: AbortController | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let refreshing = false
  let pending: {
    fingerprint: string
    key: string
    resources: Map<string, string>
  } | undefined
  function stopObservation() {
    detailVersion++
    controller?.abort()
    clearTimeout(reconnectTimer)
    clearInterval(pollTimer)
    controller = undefined
    refreshing = false
  }
  function closeDetail() {
    stopObservation()
    state.detailOpen = false
    state.activeRun = undefined
    state.events = []
    state.artifacts = []
  }
  /**
   * 拉取模型目录（GET /api/gw/models），逐页拉全。
   * pageSize 上限 100（后端 PagerDto @Max(100)），返回满页就继续翻下一页。
   * 失败时保留已拉到的条目：发布表单仍可用，不阻断工作流编辑。
   */
  async function loadModels() {
    if (state.modelsLoading) {
      return
    }
    state.modelsLoading = true
    const collected: API.GwModel[] = []
    try {
      const pageSize = 100
      let received = 0
      // 最多 20 页（2000 条）防御异常 total / 后端不推进游标的情况
      for (let page = 1; page <= 20; page++) {
        const result = await modelList({ page, pageSize, status: 'enabled' })
        const raw = result.items ?? []
        // 是否满页按后端原始条数判断，不能用过滤后的条数（否则会提前停止）
        received += raw.length
        collected.push(...raw.filter(item => item.status === 'enabled'))
        const total = result.total ?? 0
        if (raw.length < pageSize || (total > 0 && received >= total)) {
          break
        }
      }
      state.models = collected
    }
    catch {
      state.models = collected
    }
    finally {
      state.modelsLoading = false
    }
  }

  /**
   * 能力目录：工作流编辑器里可勾选的内置工具、技能、MCP 工具、外部系统动作。
   * 拉取失败时退化为内置工具常量，避免整页不可用。
   */
  async function loadCapabilities() {
    try {
      state.capabilities = await piCatalogApi.capabilities()
      state.capabilitiesFailed = false
    }
    catch {
      state.capabilitiesFailed = true
      state.capabilities = {
        builtinTools: PI_TOOLS.map(code => ({ code, label: code, risk: code === 'bash' ? 'exec' : 'readonly' })),
        skills: [],
        mcpServers: [],
        externalSystems: [],
      }
    }
  }

  function reset() {
    scopeVersion++
    closeDetail()
    state.workflows = []
    state.workflowPage = 1
    state.workflowTotal = 0
    state.selectedWorkflowSnapshot = undefined
    state.runs = []
    state.page = 1
    state.total = 0
    state.task = ''
    state.resourceInput = ''
    state.resourceKeys = []
    state.exportOutput = false
    state.workflowName = ''
    state.submitOpen = false
    state.publishOpen = false
    state.fileOpen = false
    state.files = []
    state.filePath = ''
    state.fileMarker = ''
    state.writebackResults = {}
    state.publishForm = newPiPublishForm()
    state.notice = ''
    state.error = ''
    state.publishErrors = {}
    state.submitErrors = {}
    state.fileError = ''
    pending = undefined
  }

  async function initialize() {
    if (!canView.value) {
      return
    }
    void loadModels()
    void loadCapabilities()
    const version = ++scopeVersion
    closeDetail()
    state.task = ''
    state.resourceInput = ''
    state.resourceKeys = []
    state.exportOutput = false
    state.workflowName = ''
    state.submitOpen = false
    state.publishOpen = false
    state.fileOpen = false
    state.files = []
    state.filePath = ''
    state.fileMarker = ''
    state.writebackResults = {}
    state.publishForm = newPiPublishForm()
    state.notice = ''
    state.error = ''
    state.publishErrors = {}
    state.submitErrors = {}
    state.fileError = ''
    pending = undefined
    state.loading = true
    try {
      const [workflows, page] = await Promise.all([
        api.definitionPage(1, state.workflowPageSize),
        api.runs(1, state.pageSize),
      ])
      if (disposed || version !== scopeVersion) {
        return
      }
      state.workflows = workflows.items
      state.workflowTotal = workflows.totalItems
      state.workflowPage = 1
      state.runs = page.items
      state.total = page.totalItems
      state.page = 1
      state.workflowName = workflows.items[0]?.name || ''
      state.selectedWorkflowSnapshot = workflows.items[0]
    }
    catch (error) {
      if (version === scopeVersion) {
        state.error = piErrorMessage(error)
      }
    }
    finally {
      if (version === scopeVersion) {
        state.loading = false
      }
    }
  }
  async function loadRuns(page = state.page) {
    const version = scopeVersion
    try {
      const result = await api.runs(page, state.pageSize)
      if (disposed || version !== scopeVersion) {
        return
      }
      state.runs = result.items
      state.total = result.totalItems
      state.page = page
    }
    catch (error) {
      if (version === scopeVersion) {
        state.error = piErrorMessage(error)
      }
    }
  }
  async function loadWorkflows(page = state.workflowPage, keyword = '') {
    const version = scopeVersion
    try {
      const result = await api.definitionPage(page, state.workflowPageSize, keyword)
      if (disposed || version !== scopeVersion) {
        return
      }
      state.workflows = result.items
      state.workflowTotal = result.totalItems
      state.workflowPage = page
      if (state.workflowName === '') {
        state.workflowName = result.items[0]?.name || ''
        state.selectedWorkflowSnapshot = result.items[0]
      }
    }
    catch (error) {
      if (version === scopeVersion) {
        state.error = piErrorMessage(error)
      }
    }
  }
  function editWorkflow(workflow?: PiWorkflow) {
    if (!canManage.value) {
      return
    }
    // 能力目录在页面初始化时只拉一次；打开弹窗时再拉一次，
    // 避免刚在外部系统管理里登记的动作仍显示为 0 个/不可选。
    void loadCapabilities()
    const definition = workflow?.definition
    state.publishForm = definition
      ? {
          name: workflow.name,
          description: workflow.description,
          model: definition.model || '',
          prompt: definition.systemPrompt,
          tools: [...definition.tools],
          skills: [...(definition.skills ?? [])],
          mcpServers: (definition.mcpServers ?? []).map(ref => ({ server: ref.server })),
          externalSystems: (definition.externalSystems ?? []).map(ref => ({
            system: ref.system,
            all: ref.all === true,
            actions: [...(ref.actions ?? [])],
            writeConfirm: ref.writeConfirm !== false,
          })),
          ...definition.sandbox,
          exportOutput: definition.allowOutputExport === true,
        }
      : newPiPublishForm()
    state.publishErrors = {}
    state.publishOpen = true
  }
  async function publish() {
    if (!canManage.value || state.saving) {
      return
    }
    const version = scopeVersion
    state.publishErrors = validatePiPublishForm(state.publishForm)
    if (Object.keys(state.publishErrors).length > 0) {
      return
    }
    state.saving = true
    try {
      const result = await api.publish(piPublishPayload(state.publishForm))
      if (version !== scopeVersion || disposed) {
        return
      }
      state.workflowName = result.name
      state.selectedWorkflowSnapshot = result
      state.publishOpen = false
      await loadWorkflows(1)
      state.notice = `已发布 ${result.name} v${result.version}；历史版本保持不变。`
    }
    catch {
      // 后端错误由全局 message 弹窗提示，编辑框内不再重复展示
    }
    finally {
      state.saving = false
    }
  }
  function showSubmit(name = state.workflowName) {
    if (!canRun.value) {
      return
    }
    state.workflowName = name
    state.selectedWorkflowSnapshot = state.workflows.find(item => item.name === name)
    state.submitErrors = {}
    state.submitOpen = true
  }
  function addResource(key: string) {
    const normalized = key.trim()
    if (!normalized || normalized.length > 1024 || normalized.split('/').some(part => !part || part === '..' || part === '.') || [...normalized].some(char => char === '\\' || char.charCodeAt(0) < 32)) {
      state.submitErrors.resource = '请输入合法的网盘相对文件路径'
      return
    }
    if (state.resourceKeys.length >= 10) {
      state.submitErrors.resource = '每个任务最多选择 10 个文件'
      return
    }
    if (!state.resourceKeys.includes(normalized)) {
      state.resourceKeys.push(normalized)
    }
    state.submitErrors.resource = ''
    state.resourceInput = ''
  }
  async function browseFiles(path = state.filePath, more = false) {
    if (!access.has('netdisk:manage:list') || !canRun.value) {
      return
    }
    const version = scopeVersion
    state.fileError = ''
    state.fileLoading = true
    state.fileOpen = true
    try {
      const result = await api.files(path, more ? state.fileMarker : '')
      if (version !== scopeVersion || disposed) {
        return
      }
      state.files = more ? [...state.files, ...result.list].slice(-500) : result.list
      state.filePath = path
      state.fileMarker = result.marker
    }
    catch (error) {
      if (version === scopeVersion) {
        state.fileError = piErrorMessage(error)
      }
    }
    finally {
      state.fileLoading = false
    }
  }
  function submitFormErrors(): Record<string, string> {
    const errors: Record<string, string> = {}
    if (!selectedWorkflow.value) {
      errors.workflow = '请选择工作流'
    }
    if (!state.task.trim()) {
      errors.task = '请填写任务内容'
    }
    else if (state.task.length > 16000) {
      errors.task = '任务内容不能超过 16000 个字符'
    }
    if (state.resourceInput.trim()) {
      errors.resource = '请先添加文件路径，或清空未确认的资源输入'
    }
    if (state.resourceKeys.length > 10) {
      errors.resource = '每个任务最多选择 10 个文件'
    }
    return errors
  }
  async function submit() {
    if (!canRun.value || state.saving) {
      return
    }
    const version = scopeVersion
    state.submitErrors = submitFormErrors()
    if (Object.keys(state.submitErrors).length > 0) {
      return
    }
    const workflow = selectedWorkflow.value
    if (!workflow) {
      return
    }
    state.saving = true
    try {
      const keys = [...state.resourceKeys].sort()
      const payload: PiSubmission = { workflow: state.workflowName, task: state.task, idempotency_key: '', allow_output_export: state.exportOutput && workflow.definition.allowOutputExport === true }
      const fingerprint = JSON.stringify({ payload, keys })
      if (!pending || pending.fingerprint !== fingerprint) {
        pending = { fingerprint, key: createUuid(), resources: new Map() }
      }
      const submission = pending
      for (const key of keys) {
        if (!submission.resources.has(key)) {
          const registered = await api.registerResource(key)
          if (version !== scopeVersion || disposed) {
            return
          }
          submission.resources.set(key, registered.id)
        }
      }
      payload.idempotency_key = submission.key
      payload.resource_ids = keys.map(key => submission.resources.get(key)!)
      const run = await api.submit(payload)
      if (version !== scopeVersion || disposed) {
        return
      }
      state.submitOpen = false
      state.tab = 'runs'
      await loadRuns(1)
      if (version === scopeVersion && !disposed) {
        await openRun(run.id)
      }
    }
    catch {
      // 后端错误由全局 message 弹窗提示，编辑框内不再重复展示
    }
    finally {
      state.saving = false
    }
  }
  function detailCurrent(version: number) {
    return !disposed && version === detailVersion && state.detailOpen
  }
  async function readHistory(id: string, version: number) {
    for (let page = 0; page < 10; page++) {
      const events = await api.events(id, state.events.at(-1)?.id || 0)
      if (!detailCurrent(version)) {
        return
      }
      state.events = mergePiEvents(state.events, events).slice(-20000)
      state.eventsMore = events.length === 500
      if (!state.eventsMore) {
        break
      }
    }
  }
  async function refreshDetail(version = detailVersion) {
    if (!state.activeRun || !detailCurrent(version) || refreshing) {
      return
    }
    refreshing = true
    const id = state.activeRun.id
    try {
      const run = await api.run(id)
      if (!detailCurrent(version)) {
        return
      }
      state.activeRun = run
      await readHistory(id, version)
      if (!detailCurrent(version)) {
        return
      }
      const artifacts = await api.artifacts(id)
      if (!detailCurrent(version)) {
        return
      }
      state.artifacts = artifacts
      if (!isActivePiRun(run)) {
        controller?.abort()
        clearTimeout(reconnectTimer)
        clearInterval(pollTimer)
        state.streamStatus = run.status === 'interrupted' ? '任务已中断，等待手动继续' : '任务已结束'
      }
    }
    catch (error) {
      if (detailCurrent(version)) {
        state.detailError = piErrorMessage(error)
        if (/not found|permission|401|1101|1105|过期|权限/i.test(error instanceof Error ? error.message : '')) {
          state.activeRun = undefined
          state.events = []
          state.artifacts = []
          stopObservation()
        }
      }
    }
    finally {
      if (version === detailVersion) {
        refreshing = false
      }
    }
  }
  async function connectStream(id: string, version: number, attempt = 0) {
    if (!detailCurrent(version) || !isActivePiRun(state.activeRun)) {
      return
    }
    controller = new AbortController()
    const signal = controller.signal
    try {
      state.streamStatus = attempt ? `重连进度流 (${attempt}/3)` : '正在连接实时进度'
      await api.stream(id, signal, (event) => {
        if (!detailCurrent(version) || signal.aborted) {
          return
        }
        state.events = mergePiEvents(state.events, [event]).slice(-20000)
        state.streamStatus = '实时进度已连接'
      }, state.events.at(-1)?.id || 0)
    }
    catch (error) {
      if (!detailCurrent(version) || signal.aborted) {
        return
      }
      if (error instanceof PiStreamError && [401, 403, 404, 1101, 1105].includes(error.status)) {
        state.detailError = piErrorMessage(error)
        state.activeRun = undefined
        state.events = []
        state.artifacts = []
        stopObservation()
        return
      }
    }
    if (!detailCurrent(version) || signal.aborted) {
      return
    }
    await refreshDetail(version)
    if (!detailCurrent(version) || !isActivePiRun(state.activeRun)) {
      return
    }
    if (attempt < 3) {
      reconnectTimer = setTimeout(() => void connectStream(id, version, attempt + 1), 1000 * 2 ** attempt)
    }
    else {
      state.streamStatus = '实时流暂不可用，已切换为每 5 秒读取事件历史'
    }
  }
  async function openRun(id: string) {
    closeDetail()
    const version = detailVersion
    state.detailOpen = true
    state.detailLoading = true
    state.detailError = ''
    state.streamStatus = ''
    try {
      const run = await api.run(id)
      if (!detailCurrent(version)) {
        return
      }
      state.activeRun = run
      await refreshDetail(version)
      if (!detailCurrent(version) || !isActivePiRun(state.activeRun)) {
        return
      }
      pollTimer = setInterval(() => void refreshDetail(version), 5000)
      void connectStream(id, version)
    }
    catch (error) {
      if (detailCurrent(version)) {
        state.detailError = piErrorMessage(error)
      }
    }
    finally {
      if (detailCurrent(version)) {
        state.detailLoading = false
      }
    }
  }
  async function cancel(run: PiRun, confirmed: boolean) {
    if (!confirmed || !canCancel(run)) {
      return
    }
    const version = scopeVersion
    try {
      await api.cancel(run.id)
      if (version !== scopeVersion || disposed) {
        return
      }
      await loadRuns()
      if (state.activeRun?.id === run.id) {
        await refreshDetail()
      }
    }
    catch (error) {
      if (version === scopeVersion) {
        state.error = piErrorMessage(error)
      }
    }
  }
  async function resume(run: PiRun) {
    if (!canResume.value || !canAccessRun(run) || !run.recovery?.canResume) return
    const requestId = resumeRequests.get(run.id) ?? createUuid()
    resumeRequests.set(run.id, requestId)
    await api.resume(run.id, requestId)
    resumeRequests.delete(run.id)
    await loadRuns()
    await openRun(run.id)
  }
  async function rerun(run: PiRun) {
    if (!canRun.value || !canAccessRun(run)) return
    const key = `rerun:${run.id}`
    const requestId = resumeRequests.get(key) ?? createUuid()
    resumeRequests.set(key, requestId)
    const created = await api.rerun(run.id, requestId)
    resumeRequests.delete(key)
    await loadRuns()
    await openRun(created.id)
  }
  async function retryDelivery(run: PiRun) {
    if (!canRun.value || !run.recovery?.canDeliver || !canAccessRun(run)) return
    const key = `delivery:${run.id}`
    const requestId = resumeRequests.get(key) ?? createUuid()
    resumeRequests.set(key, requestId)
    await api.retryDelivery(run.id, requestId)
    resumeRequests.delete(key)
    await openRun(run.id)
  }
  async function recoveryData(run: PiRun, action: 'inspect' | 'purge', confirmed = false) {
    if (!canManageRecovery.value || !canAccessRun(run) || (action === 'purge' && !confirmed)) return
    const key = `${action}:${run.id}`
    const requestId = resumeRequests.get(key) ?? createUuid()
    resumeRequests.set(key, requestId)
    await api.recoveryData(run.id, action, requestId, confirmed)
    resumeRequests.delete(key)
    await openRun(run.id)
  }
  async function download(artifact: PiArtifact) {
    if (!state.activeRun || !canView.value) {
      return
    }
    const version = detailVersion
    try {
      const content = await api.download(state.activeRun.id, artifact.id)
      if (detailCurrent(version)) {
        savePiArtifact(content)
      }
    }
    catch (error) {
      if (detailCurrent(version)) {
        state.detailError = piErrorMessage(error)
      }
    }
  }
  async function writeback(artifact: PiArtifact, confirmed: boolean) {
    if (!confirmed || !canWriteback.value || !state.activeRun || state.writebackResults[artifact.id] || state.writing.includes(artifact.id)) {
      return
    }
    const version = detailVersion
    state.writing.push(artifact.id)
    try {
      await api.writeback(state.activeRun.id, artifact.id)
      if (detailCurrent(version)) {
        state.writebackResults[artifact.id] = '写回成功'
      }
    }
    catch (error) {
      if (detailCurrent(version)) {
        state.writebackResults[artifact.id] = `写回未确认：${piErrorMessage(error)}。请检查网盘或联系管理员，系统不会自动重试。`
      }
    }
    finally {
      state.writing = state.writing.filter(id => id !== artifact.id)
    }
  }
  onScopeDispose(() => {
    disposed = true
    scopeVersion++
    stopObservation()
  })
  return { state, canView, canRun, canManage, canManageRuns, canAccessRun, canResume, canManageRecovery, resume, rerun, retryDelivery, recoveryData, canCancel, canWriteback, selectedWorkflow, reset, initialize, loadModels, loadCapabilities, loadRuns, loadWorkflows, editWorkflow, publish, showSubmit, addResource, browseFiles, submit, openRun, closeDetail, refreshDetail, cancel, download, writeback }
}
