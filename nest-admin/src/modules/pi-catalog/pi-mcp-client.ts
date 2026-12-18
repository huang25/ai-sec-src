import { BadRequestException, ServiceUnavailableException } from '@nestjs/common'

export interface McpToolDescriptor {
  name: string
  title?: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}

export interface McpCallResult {
  /** 供模型阅读的文本：content[] 里的文本、资源正文，图片/音频转为说明 */
  text: string
  /** structuredContent，缺省时退化为解析后的 content */
  structured: unknown
  isError: boolean
}

interface JsonRpcResponse {
  id?: number | string
  result?: unknown
  error?: { code?: number, message?: string }
}

/** 服务端宣告会话失效（404）。上层据此重建会话并重试一次。 */
class SessionExpiredError extends Error {}

const DEFAULT_PROTOCOL_VERSION = '2025-06-18'

/**
 * SSE 帧分隔符：空行结束一帧。
 * 规范允许 LF 与 CRLF，实际服务两种都有——官方 Python SDK / sse-starlette 默认 CRLF，
 * 只按 `\n\n` 切会把 CRLF 流切成“没有帧”。
 */
const SSE_FRAME_BOUNDARY = /\r?\n\r?\n/

/**
 * MCP 客户端，支持两种传输：
 *
 * - `http`：Streamable HTTP（2025-03-26 起）。单一端点，POST 上行，响应可以是 JSON 或 SSE；
 *   初始化响应可能下发 `Mcp-Session-Id`，后续请求必须回带，并携带 `MCP-Protocol-Version`。
 * - `sse`：旧版 HTTP+SSE（2024-11-05）。先 GET 建立事件流，从 `endpoint` 事件取 POST 地址，
 *   消息发到该地址，响应从事件流返回。
 *
 * 会话被服务端终止（404）时自动重建会话并重试一次，这是规范要求的行为。
 */
export class PiMcpClient {
  private sessionId: string | undefined
  private protocolVersion = DEFAULT_PROTOCOL_VERSION
  private nextId = 1
  /** 旧 SSE 传输：消息上行地址与事件流读取状态 */
  private sseEndpoint: string | undefined
  private sseReady: Promise<void> | undefined
  private readonly ssePending = new Map<number | string, (response: JsonRpcResponse) => void>()
  private readonly sseAbort = new AbortController()

  constructor(
    private readonly endpoint: string,
    private readonly headers: Record<string, string> = {},
    private readonly timeoutMs = 20000,
    private readonly transport: 'http' | 'sse' = 'http',
  ) {}

  async initialize(): Promise<void> {
    const result = await this.request('initialize', {
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'ai-sec-platform', version: '1.0.0' },
    }) as { protocolVersion?: unknown } | undefined
    if (typeof result?.protocolVersion === 'string' && result.protocolVersion !== '')
      this.protocolVersion = result.protocolVersion
    await this.notify('notifications/initialized')
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    const tools: McpToolDescriptor[] = []
    let cursor: string | undefined
    for (let page = 0; page < 50; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}) as {
        tools?: {
          name?: string
          title?: string
          description?: string
          inputSchema?: Record<string, unknown>
          outputSchema?: Record<string, unknown>
        }[]
        nextCursor?: string
      }
      for (const tool of result?.tools ?? []) {
        if (typeof tool.name !== 'string' || tool.name === '')
          continue
        tools.push({
          name: tool.name,
          title: tool.title,
          description: tool.description ?? '',
          inputSchema: tool.inputSchema ?? {},
          outputSchema: tool.outputSchema,
        })
      }
      cursor = typeof result?.nextCursor === 'string' && result.nextCursor !== '' ? result.nextCursor : undefined
      if (!cursor)
        break
    }
    return tools
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    const result = await this.request('tools/call', { name, arguments: args }) as {
      content?: unknown
      structuredContent?: unknown
      isError?: boolean
    }
    return {
      text: formatContent(result?.content),
      structured: result?.structuredContent !== undefined ? result.structuredContent : result?.content ?? null,
      isError: result?.isError === true,
    }
  }

  /** 关闭旧 SSE 传输留下的长连接 */
  close(): void {
    this.sseAbort.abort()
  }

  private async notify(method: string): Promise<void> {
    await this.send({ jsonrpc: '2.0', method }, false)
  }

  private async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.once(method, params)
    }
    catch (error) {
      if (error instanceof SessionExpiredError && method !== 'initialize') {
        this.sessionId = undefined
        await this.initialize()
        return this.once(method, params)
      }
      throw error
    }
  }

  private async once(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++
    const response = await this.send({ jsonrpc: '2.0', id, method, params }, method !== 'initialize')
    if (!response)
      throw new ServiceUnavailableException(`MCP ${method} 未返回数据`)
    if (response.error)
      throw new BadRequestException(`MCP ${method} 调用失败：${response.error.message ?? response.error.code ?? '未知错误'}`)
    return response.result
  }

  private async send(body: Record<string, unknown>, withVersion: boolean): Promise<JsonRpcResponse | undefined> {
    if (this.transport === 'sse')
      return this.sendLegacySse(body, withVersion)
    return this.sendStreamableHttp(body, withVersion)
  }

  private async sendStreamableHttp(body: Record<string, unknown>, withVersion: boolean): Promise<JsonRpcResponse | undefined> {
    let response: Response
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'accept': 'application/json, text/event-stream',
          ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
          ...(withVersion ? { 'mcp-protocol-version': this.protocolVersion } : {}),
          ...this.headers,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    }
    catch (error) {
      throw new ServiceUnavailableException(`MCP 服务地址无法连接：${(error as Error).message}`)
    }

    const session = response.headers.get('mcp-session-id')
    if (session)
      this.sessionId = session

    if (response.status === 404 && this.sessionId !== undefined)
      throw new SessionExpiredError('MCP session expired')

    const requestId = body.id
    if (typeof requestId !== 'string' && typeof requestId !== 'number')
      return undefined

    if (!response.ok)
      throw new ServiceUnavailableException(`MCP 服务返回 HTTP ${response.status}`)

    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream'))
      return await response.json() as JsonRpcResponse

    return this.readSseForId(await response.text(), requestId)
  }

  /**
   * 旧版 HTTP+SSE：
   * GET 建立事件流 → 等 `endpoint` 事件拿到上行地址 → POST 消息 → 响应从事件流读取。
   */
  private async sendLegacySse(body: Record<string, unknown>, withVersion: boolean): Promise<JsonRpcResponse | undefined> {
    await this.ensureLegacySse()
    const target = this.sseEndpoint
    if (!target)
      throw new ServiceUnavailableException('MCP SSE 连接未返回消息地址')

    const requestId = body.id
    if (typeof requestId !== 'string' && typeof requestId !== 'number') {
      await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      }).catch((error) => {
        throw new ServiceUnavailableException(`MCP SSE 消息发送失败：${(error as Error).message}`)
      })
      return undefined
    }

    const id = requestId
    const responsePromise = new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ssePending.delete(id)
        reject(new ServiceUnavailableException('MCP SSE 响应超时'))
      }, this.timeoutMs)
      this.ssePending.set(id, (response) => {
        clearTimeout(timer)
        resolve(response)
      })
    })

    try {
      await fetch(target, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(withVersion ? { 'mcp-protocol-version': this.protocolVersion } : {}),
          ...this.headers,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    }
    catch (error) {
      this.ssePending.delete(id)
      throw new ServiceUnavailableException(`MCP SSE 消息发送失败：${(error as Error).message}`)
    }

    return responsePromise
  }

  /** 建立旧 SSE 事件流，解析出上行地址；重复调用复用同一连接。 */
  private ensureLegacySse(): Promise<void> {
    if (this.sseReady !== undefined)
      return this.sseReady

    this.sseReady = (async () => {
      let response: Response
      try {
        response = await fetch(this.endpoint, {
          method: 'GET',
          headers: { accept: 'text/event-stream', ...this.headers },
          signal: this.sseAbort.signal,
        })
      }
      catch (error) {
        throw new ServiceUnavailableException(`MCP SSE 地址无法连接：${(error as Error).message}`)
      }
      if (!response.ok || response.body === null)
        throw new ServiceUnavailableException(`MCP SSE 服务返回 HTTP ${response.status}`)

      const endpointReady = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new ServiceUnavailableException('MCP SSE 连接等待 endpoint 事件超时')), this.timeoutMs)
        this.sseEndpointResolve = () => {
          clearTimeout(timer)
          resolve()
        }
        this.sseEndpointReject = (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })

      void this.consumeSse(response.body)
      await endpointReady
    })()

    return this.sseReady
  }

  private sseEndpointResolve: (() => void) | undefined
  private sseEndpointReject: ((error: Error) => void) | undefined

  private async consumeSse(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done)
          break
        buffer += decoder.decode(value, { stream: true })
        // 帧分隔符按 SSE 规范同时接受 LF 与 CRLF：
        // 官方 Python SDK / sse-starlette 默认发 `\r\n\r\n`，只找 `\n\n` 会一帧都切不出来，
        // 表现为「endpoint event timed out」，与网络快慢无关。
        let boundary = SSE_FRAME_BOUNDARY.exec(buffer)
        while (boundary) {
          this.handleSseFrame(buffer.slice(0, boundary.index))
          buffer = buffer.slice(boundary.index + boundary[0].length)
          boundary = SSE_FRAME_BOUNDARY.exec(buffer)
        }
      }
    }
    catch {
      // 连接被关闭属于正常退出；由超时兜底
    }
    finally {
      reader.releaseLock()
    }
  }

  private handleSseFrame(frame: string): void {
    let event = 'message'
    const data: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:'))
        event = line.slice(6).trim()
      else if (line.startsWith('data:'))
        data.push(line.slice(5).trim())
    }
    const payload = data.join('')

    if (event === 'endpoint') {
      this.sseEndpoint = new URL(payload, this.endpoint).toString()
      this.sseEndpointResolve?.()
      return
    }

    if (event !== 'message' || payload === '')
      return

    let parsed: JsonRpcResponse
    try {
      parsed = JSON.parse(payload) as JsonRpcResponse
    }
    catch {
      return
    }
    if (parsed.id === undefined)
      return
    const resolver = this.ssePending.get(parsed.id)
    if (resolver) {
      this.ssePending.delete(parsed.id)
      resolver(parsed)
    }
  }

  private readSseForId(raw: string, id: number | string): JsonRpcResponse | undefined {
    for (const frame of raw.split(/\r?\n\r?\n/)) {
      const data = frame.split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim())
        .join('')
      if (!data)
        continue
      let parsed: JsonRpcResponse
      try {
        parsed = JSON.parse(data) as JsonRpcResponse
      }
      catch {
        continue
      }
      if (parsed.id === id)
        return parsed
    }
    return undefined
  }
}

/** 把 MCP 的 content[] 转成模型可读文本：图片/音频只给说明，避免 base64 灌进上下文 */
function formatContent(content: unknown): string {
  if (!Array.isArray(content))
    return typeof content === 'string' ? content : JSON.stringify(content ?? null)
  const parts: string[] = []
  for (const block of content as Record<string, unknown>[]) {
    const type = block?.type
    if (type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
    else if (type === 'image' || type === 'audio') {
      const size = typeof block.data === 'string' ? block.data.length : 0
      parts.push(`[${type === 'image' ? '图片' : '音频'} ${String(block.mimeType ?? 'unknown')}, 约 ${size} 字节]`)
    }
    else if (type === 'resource') {
      const resource = block.resource as Record<string, unknown> | undefined
      const uri = String(resource?.uri ?? '')
      const text = typeof resource?.text === 'string' ? resource.text : ''
      parts.push(text === '' ? `[资源 ${uri}]` : `[资源 ${uri}]\n${text}`)
    }
    else if (type === 'resource_link') {
      parts.push(`[资源链接 ${String(block.uri ?? '')}]`)
    }
    else {
      parts.push(JSON.stringify(block))
    }
  }
  return parts.join('\n')
}

/** 由 config 的 headers / env 组装请求头。凭据为明文，直接透传。 */
export function mcpHeaders(config: Record<string, unknown>): Record<string, string> {
  const headers = config?.headers
  if (!headers || typeof headers !== 'object' || Array.isArray(headers))
    return {}
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (typeof value === 'string')
      result[key] = value
  }
  return result
}
