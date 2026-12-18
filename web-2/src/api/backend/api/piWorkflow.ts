import { useUserStore } from '@/store/modules/user'
import { baseApiUrl, handleExpiredSession, request } from '@/utils/request'

/** 工作流只引用 MCP 服务；工具白名单由服务自身的 allowedTools 决定 */
export interface PiMcpRef {
  server: string
}
export interface PiExtRef {
  system: string
  /** true 表示整系统：HTTP 型由服务端展开动作，MCP 型由运行期发现工具 */
  all?: boolean
  actions?: string[]
  writeConfirm?: boolean
}
export interface PiDefinition {
  description: string
  model?: string
  systemPrompt: string
  skills: string[]
  mcpServers: PiMcpRef[]
  externalSystems: PiExtRef[]
  tools: string[]
  allowedPaths: string[]
  sandbox: {
    image: string
    memoryMb: number
    cpus: number
    timeoutSec: number
  }
  mounts: never[]
  allowOutputExport?: boolean
}
export interface PiWorkflow {
  id: number
  tenantId: string
  name: string
  version: number
  description: string
  definition: PiDefinition
  createdAt: string
}
export type PiRunStatus = 'queued' | 'running' | 'interrupted' | 'recovering' | 'succeeded' | 'failed' | 'cancelled'
export interface PiRecoveryView {
  available: boolean
  canResume: boolean
  canDeliver?: boolean
  notice?: string | null
  reason: string | null
  resumeCount: number
  interruptedAt?: string | null
}
export interface PiRun {
  id: string
  userId: number
  userName?: string
  tenantId: string
  workflowName: string
  workflowVersion: number
  status: PiRunStatus
  recovery?: PiRecoveryView
  recoveryStorage?: { status?: string, purged?: boolean, sessionBytes?: number, workspaceBytes?: number, jobBytes?: number, error?: string | null }
  modelRef: string
  task?: string
  result: Record<string, unknown> | null
  error: string | null
  authorizationSnapshot?: {
    allowOutputExport?: boolean
  }
  createdAt: string
  updatedAt: string
}
export interface PiEvent {
  id: number
  type: string
  payload: Record<string, unknown>
  createdAt?: string
}
export interface PiArtifact {
  id: string
  path: string
  size: number
  sha256: string
  createdAt: string
}
export interface PiArtifactContent {
  path: string
  size: number
  sha256: string
  content: string
}
export interface PiRunPage {
  items: PiRun[]
  totalItems: number
  page: number
  pageSize: number
}
/** 管理列表通用分页返回形状 */
export interface PiPage<T> {
  items: T[]
  totalItems: number
  page: number
  pageSize: number
}
export interface PiSubmission {
  task: string
  idempotency_key: string
  workflow: string
  resource_ids?: string[]
  allow_output_export?: boolean
}
export interface PiFile {
  name: string
  type: 'file' | 'dir'
  fsize?: string
  belongTo?: string
}
export class PiStreamError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}
export function createPiWorkflowApi(send = request, getToken = () => useUserStore().token, fetcher: typeof fetch = (input, init) => fetch(input, init), baseUrl?: string) {
  // baseUrl 惰性求值：模块顶层 createPiWorkflowApi() 与 utils/request ← user store ← api 聚合存在循环依赖，
  // 默认参数立即读取 baseApiUrl 会命中 TDZ（ Cannot access 'baseApiUrl' before initialization），
  // 延迟到 stream 调用时再取值可安全绕开环内初始化顺序问题。
  const resolvedBaseUrl = () => baseUrl ?? baseApiUrl ?? ''
  const root = '/api/pi-workflows'
  const segment = (value: string) => encodeURIComponent(value)
  const get = <Result>(path: string, params?: Record<string, unknown>) => send<Result>(`${root}${path}`, { method: 'GET', params })
  const post = <Result>(path: string, data?: unknown) => send<Result>(`${root}${path}`, { method: 'POST', data })
  return {
    definitions: () => get<PiWorkflow[]>('/definitions'),
    definitionPage: (page: number, pageSize: number, keyword?: string) =>
      get<PiPage<PiWorkflow>>('/definitions', { page, pageSize, ...(keyword ? { keyword } : {}) }),
    publish: (data: {
      name: string
      description: string
      definition: PiDefinition
    }) => post<PiWorkflow>('/definitions', data),
    registerResource: (objectKey: string) => post<{
      id: string
    }>('/resources/netdisk', { object_key: objectKey }),
    submit: (data: PiSubmission) => post<PiRun>('/runs', data),
    runs: (page = 1, pageSize = 20) => get<PiRunPage>('/runs', { page, pageSize }),
    run: (id: string) => get<PiRun>(`/runs/${segment(id)}`),
    events: (id: string, after = 0) => get<PiEvent[]>(`/runs/${segment(id)}/events`, { after }),
    cancel: (id: string) => post<PiRun>(`/runs/${segment(id)}/cancel`),
    resume: (id: string, requestId: string) => post<PiRun>(`/runs/${segment(id)}/resume`, { request_id: requestId }),
    retryDelivery: (id: string, requestId: string) => post<PiRun>(`/runs/${segment(id)}/retry-delivery`, { request_id: requestId }),
    rerun: (id: string, requestId: string) => post<PiRun>(`/runs/${segment(id)}/rerun`, { request_id: requestId }),
    recoveryData: (id: string, action: 'inspect' | 'purge', requestId: string, confirm: boolean) =>
      post<PiRun>(`/runs/${segment(id)}/recovery-data/${action}`, { request_id: requestId, confirm }),
    artifacts: (id: string) => get<PiArtifact[]>(`/runs/${segment(id)}/artifacts`),
    download: (id: string, artifactId: string) => send<PiArtifactContent>(`${root}/runs/${segment(id)}/artifacts/${segment(artifactId)}`, { method: 'GET', timeout: 120000 }),
    writeback: async (id: string, artifactId: string): Promise<void> => {
      await post(`/runs/${segment(id)}/artifacts/${segment(artifactId)}/writeback`)
    },
    files: (path: string, marker = '') => send<{
      list: PiFile[]
      marker: string
    }>('/api/netdisk/manage/list', { method: 'GET', params: { path, marker } }),
    async stream(id: string, signal: AbortSignal, onEvent: (event: PiEvent) => void, after = 0) {
      const token = getToken()
      const response = await fetcher(`${resolvedBaseUrl().replace(/\/$/, '')}${root}/runs/${segment(id)}/stream`, {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Last-Event-ID': String(after), 'Accept': 'text/event-stream' },
        signal,
        cache: 'no-store',
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
        const body = await response.json().catch(() => null)
        handleExpiredSession(body?.code ?? response.status, body?.message)
        throw new PiStreamError(body?.message || '进度流不可用，正在使用事件历史恢复', body?.code ?? response.status)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const parser = createPiSseParser(onEvent)
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read()
          if (done) {
            break
          }
          parser(decoder.decode(value, { stream: true }))
        }
        parser(decoder.decode())
      }
      finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }
    },
  }
}
export function createPiSseParser(onEvent: (event: PiEvent) => void) {
  let buffer = ''
  return (text: string) => {
    buffer += text
    if (buffer.length > 2 * 1024 * 1024) {
      throw new Error('进度事件超过浏览器安全上限')
    }
    while (true) {
      const boundary = /\r?\n\r?\n/.exec(buffer)
      if (!boundary) {
        break
      }
      const frame = buffer.slice(0, boundary.index)
      buffer = buffer.slice(boundary.index + boundary[0].length)
      let id = 0
      let type = ''
      const data: string[] = []
      for (const line of frame.split(/\r?\n/)) {
        const separator = line.indexOf(':')
        const field = separator < 0 ? line : line.slice(0, separator)
        const value = separator < 0 ? '' : line.slice(separator + 1).replace(/^ /, '')
        if (field === 'id' && /^\d+$/.test(value)) {
          id = Number(value)
        }
        if (field === 'event') {
          type = value
        }
        if (field === 'data') {
          data.push(value)
        }
      }
      if (!Number.isSafeInteger(id) || id < 1 || !data.length || type === 'heartbeat') {
        continue
      }
      const payload: unknown = JSON.parse(data.join('\n'))
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        continue
      }
      // 服务端实时帧把入库时间放在 payload.createdAt 里；取出来放到事件上，
      // 与历史接口的事件形状保持一致，时间列与工具耗时才有值。
      const { createdAt, ...rest } = payload as Record<string, unknown> & { createdAt?: unknown }
      onEvent({
        id,
        type: type || 'message',
        payload: rest,
        ...(typeof createdAt === 'string' ? { createdAt } : {}),
      })
    }
  }
}
export function mergePiEvents(current: PiEvent[], incoming: PiEvent[]) {
  const events = new Map(current.map(event => [event.id, event]))
  for (const event of incoming) {
    if (Number.isSafeInteger(event.id) && event.id > 0) {
      events.set(event.id, event)
    }
  }
  return [...events.values()].sort((first, second) => first.id - second.id)
}
export function savePiArtifact(artifact: PiArtifactContent) {
  const content = Uint8Array.from(atob(artifact.content), char => char.charCodeAt(0))
  if (content.byteLength !== artifact.size || content.byteLength > 128 * 1024 * 1024) {
    throw new Error('产物大小校验失败')
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = artifact.path.split('/').pop() || 'artifact'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const piWorkflowApi = createPiWorkflowApi()
export type PiWorkflowApi = ReturnType<typeof createPiWorkflowApi>
