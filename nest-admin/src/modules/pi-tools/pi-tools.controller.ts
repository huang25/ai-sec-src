import { Body, Controller, Logger, NotFoundException, Param, Post } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Bypass } from '~/common/decorators/bypass.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import {
  MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
  MCP_BUSINESS_REFERENCE_DATA_ROWS,
  MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
} from '~/modules/mcp-external/mcp-external.tools'

import { ToolBusinessReferenceDataService } from './tool-business-reference-data.service'
import { ToolOcrService } from './tool-ocr.service'
import { ToolSpeechTranscribeService } from './tool-speech-transcribe.service'
import { ToolVideoFrameService } from './tool-video-frame.service'

/** 与 pi-catalog PiMcpClient 对齐的协议版本 */
const MCP_PROTOCOL_VERSION = '2025-03-26'

/** 已注册的内置 MCP 工具 server code 集合 */
const VALID_SERVER_CODES = new Set(['tool-ocr', 'tool-speech-transcribe', 'tool-video-frame', 'tool-business-reference-data'])

/** 各 server code 允许的工具名称：媒体类一对一，数据源一对多 */
const TOOL_NAME_MAP: Record<string, readonly string[]> = {
  'tool-ocr': ['parse_document'],
  'tool-speech-transcribe': ['transcribe_media'],
  'tool-video-frame': ['extract_frames'],
  'tool-business-reference-data': [
    MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
    MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
    MCP_BUSINESS_REFERENCE_DATA_ROWS,
  ],
}

/** 数据源工具的业务失败文案，与对外 /mcp 保持一致 */
const REFERENCE_DATA_LABELS: Record<string, string> = {
  [MCP_BUSINESS_REFERENCE_DATA_SCHEMA]: '数据源表头发现',
  [MCP_BUSINESS_REFERENCE_DATA_LOOKUP]: '数据源批量取数',
  [MCP_BUSINESS_REFERENCE_DATA_ROWS]: '数据源整表读取',
}

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number
  method?: string
  params?: Record<string, unknown>
}

/**
 * 内置 MCP 工具端点（原 tools/tool-ocr 独立服务收编）。
 *
 * 以 MCP StreamableHTTP 的无状态 JSON 子集暴露（initialize / tools/list / tools/call
 * / notifications/initialized），供 pi-runtime 控制面代理（PiToolProxyService → PiMcpClient）
 * 调用。调用方是本进程发起的 fetch，属于内网调用，与原 18100 独立服务行为一致（无强制鉴权）；
 * 该端点不要对外网暴露（部署时经由 nginx 的路由应控制到平台内网）。
 */
@ApiTags('Pi Tools - 内置 MCP 工具')
@Controller('pi-tools')
export class PiToolsController {
  private readonly logger = new Logger(PiToolsController.name)

  constructor(
    private readonly toolOcr: ToolOcrService,
    private readonly toolSpeechTranscribe: ToolSpeechTranscribeService,
    private readonly toolVideoFrame: ToolVideoFrameService,
    private readonly referenceData: ToolBusinessReferenceDataService,
  ) {}

  @Public()
  @Bypass() // MCP 客户端（PiMcpClient）直接读 JSON-RPC 响应体，必须跳过全局 ResOp 包装，否则协议解析静默失败
  @Timeout(660_000) // 转录/抽帧任务最长 600s + 余量，覆盖全局 15s
  @Post(':code/mcp')
  @ApiOperation({ summary: '内置 MCP 工具端点（tool-ocr / tool-speech-transcribe / tool-video-frame）' })
  async mcp(@Param('code') code: string, @Body() body: JsonRpcRequest | JsonRpcRequest[]) {
    if (!VALID_SERVER_CODES.has(code))
      throw new NotFoundException(`unknown built-in tool service: ${code}`)
    // MCP 批量请求形态当前客户端不会发送；收到时按整体非法处理，保持行为可预期
    if (Array.isArray(body))
      return this.fail(null, -32600, 'invalid request: batch is not supported')
    return await this.dispatch(code, body)
  }

  private async dispatch(code: string, body: JsonRpcRequest): Promise<Record<string, unknown>> {
    const { id, method, params } = body ?? {}
    if (typeof method !== 'string' || method === '') {
      return this.fail(id ?? null, -32600, 'invalid request: missing method')
    }

    switch (method) {
      case 'initialize':
        return this.reply(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: code, version: '1.0.0' },
        })

      // 无状态模式：通知无响应体要求，返回空 result 即可（客户端对无 id 请求不读响应）
      case 'notifications/initialized':
      case 'initialized':
        return this.reply(id, {})

      case 'tools/list':
        return this.reply(id, { tools: this.getManifest(code) })

      case 'tools/call':
        return await this.toolsCall(code, id, params)

      default:
        return this.fail(id ?? null, -32601, `method not found: ${method}`)
    }
  }

  /** 按 server code 获取工具清单 */
  private getManifest(code: string) {
    switch (code) {
      case 'tool-ocr':
        return this.toolOcr.manifest()
      case 'tool-speech-transcribe':
        return this.toolSpeechTranscribe.manifest()
      case 'tool-video-frame':
        return this.toolVideoFrame.manifest()
      case 'tool-business-reference-data':
        return this.referenceData.manifest()
      default:
        return []
    }
  }

  private async toolsCall(code: string, id: string | number | undefined, params: Record<string, unknown> | undefined) {
    const name = typeof params?.name === 'string' ? params.name : ''
    const expectedTools = TOOL_NAME_MAP[code] ?? []
    if (!expectedTools.includes(name)) {
      return this.fail(id ?? null, -32602, `unknown tool: ${name || '(missing name)'}（${code} 仅支持 ${expectedTools.join(' / ')}）`)
    }

    if (code === 'tool-business-reference-data')
      return await this.referenceDataCall(code, id, name, params)

    const args = (params?.arguments ?? {}) as { object_key?: unknown, business_scope?: unknown, business_id?: unknown }
    if (typeof args.object_key !== 'string' || args.object_key.length < 4 || args.object_key.length > 1024) {
      return this.fail(id ?? null, -32602, 'invalid arguments: object_key must be a string (4..1024)')
    }

    // 业务归属标识（可选，tool-ocr 不支持）：非法类型拒绝，字符白名单校验在工具层做
    const passthroughBusiness = code === 'tool-ocr'
      ? {}
      : {
          business_scope: args.business_scope,
          business_id: args.business_id,
        }
    for (const [key, value] of Object.entries(passthroughBusiness)) {
      if (value !== undefined && typeof value !== 'string') {
        return this.fail(id ?? null, -32602, `invalid arguments: ${key} must be a string`)
      }
    }

    const toolLabel = `${code}__${name}`

    try {
      let output: object
      switch (code) {
        case 'tool-ocr':
          output = await this.toolOcr.parseDocument(args.object_key)
          break
        case 'tool-speech-transcribe':
          output = await this.toolSpeechTranscribe.transcribeMedia(args.object_key, passthroughBusiness)
          break
        case 'tool-video-frame':
          output = await this.toolVideoFrame.extractFrames(args.object_key, passthroughBusiness)
          break
        default:
          return this.fail(id ?? null, -32602, `unknown server code: ${code}`)
      }
      return this.reply(id, {
        content: [{ type: 'text', text: JSON.stringify(output) }],
        structuredContent: output,
        isError: false,
      })
    }
    catch (error) {
      // 业务失败走 isError 通道：文本回给模型 + resultText 落审计事件
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warn(`${toolLabel} failed: ${message}`)
      const labelMap: Record<string, string> = {
        'tool-ocr': 'OCR 解析',
        'tool-speech-transcribe': '语音转录',
        'tool-video-frame': '视频抽帧',
      }
      return this.reply(id, {
        content: [{ type: 'text', text: `${labelMap[code] ?? '工具'}失败：${message}` }],
        isError: true,
      })
    }
  }

  /**
   * 业务基础数据：与对外 /mcp 共用 ToolBusinessReferenceDataService，只有错误通道不同。
   * 该端点无鉴权，参数错误回 -32602，查询失败走 isError。
   */
  private async referenceDataCall(
    code: string,
    id: string | number | undefined,
    name: string,
    params: Record<string, unknown> | undefined,
  ): Promise<Record<string, unknown>> {
    const args = (params?.arguments ?? {}) as Record<string, unknown>
    const result = await this.referenceData.call(name, args)
    if (result.status === 'error') {
      if (result.kind === 'invalid-arguments')
        return this.fail(id ?? null, -32602, result.message)
      this.logger.warn(`${code}__${name} failed: ${result.message}`)
      return this.reply(id, {
        content: [{ type: 'text', text: `${REFERENCE_DATA_LABELS[name] ?? '数据源查询'}失败：${result.message}` }],
        isError: true,
      })
    }
    return this.reply(id, {
      content: [{ type: 'text', text: JSON.stringify(result.output) }],
      structuredContent: result.output,
      isError: false,
    })
  }

  private reply(id: string | number | undefined, result: unknown): Record<string, unknown> {
    return { jsonrpc: '2.0', ...(id === undefined ? {} : { id }), result }
  }

  private fail(id: string | number | null, code: number, message: string): Record<string, unknown> {
    return { jsonrpc: '2.0', id, error: { code, message } }
  }
}
