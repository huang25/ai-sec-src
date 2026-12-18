import { Body, Controller, HttpStatus, Logger, Post, Req, Res } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { FastifyReply, FastifyRequest } from 'fastify'

import { Bypass } from '~/common/decorators/bypass.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { Public } from '~/modules/auth/decorators/public.decorator'
import { McpCredentialService } from '~/modules/mcp/mcp-credential.service'
import { SFileInfo } from '~/modules/netdisk/manager/manage.class'
import { NetDiskManageService } from '~/modules/netdisk/manager/manage.service'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { ToolBusinessReferenceDataService } from '~/modules/pi-tools/tool-business-reference-data.service'
import { ToolOcrService } from '~/modules/pi-tools/tool-ocr.service'
import { ToolSpeechTranscribeService } from '~/modules/pi-tools/tool-speech-transcribe.service'
import { ToolVideoFrameService } from '~/modules/pi-tools/tool-video-frame.service'

import { DsMcpService } from './ds-mcp.service'
import { McpAuthContext, McpAuthContextService } from './mcp-auth-context.service'
import {
  MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
  MCP_BUSINESS_REFERENCE_DATA_ROWS,
  MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
  MCP_NETDISK_DOWNLOAD_URL,
  MCP_NETDISK_LIST_FILES,
  McpToolDescriptor,
  NETDISK_TOOL_NAMES,
} from './mcp-external.tools'
import { canUseTool, DS_TOOL_PREFIX, MCP_PERMISSION_DENIED_CODE } from './mcp-permissions'
import { McpToolCatalogService } from './mcp-tool-catalog.service'

/** 与 pi-catalog PiMcpClient 对齐的 MCP 协议版本 */
const MCP_PROTOCOL_VERSION = '2025-03-26'

/** 认证失败 JSON-RPC 错误码 */
const AUTH_ERROR_CODE = -32001

/** 入参长度上限：与网盘路径语义对齐，避免超长前缀拖慢列表 */
const MAX_PATH_LENGTH = 512
// 路径中禁止出现控制字符（保留该安全校验，故关闭正则规则）
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F]/
const MAX_KEYWORD_LENGTH = 100
const MAX_MARKER_LENGTH = 1024

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number
  method?: string
  params?: Record<string, unknown>
}

/**
 * 对外统一 MCP 端点（外部客户端接入）。
 *
 * 以 StreamableHTTP 的无状态 JSON 子集暴露平台能力，供外部 MCP 客户端（如自研工具、Claude 等）
 * 用「MCP 接入管理」生成的密钥调用：
 * - 内置工具：OCR / 语音转录 / 视频抽帧（只要求有效密钥）；
 * - 网盘工具：文件列表 / 下载地址（额外校验 netdisk:manage:list / download 菜单权限，
 *   文件级 ACL 仍由网盘 service 内部校验）。
 *
 * 鉴权：每次调用从 Authorization: Bearer <secret> 提取密钥 → McpCredentialService.verify()
 * 验证，再用 McpAuthContextService 还原 IAuthUser 与实时权限；无效/缺失/已停用密钥或用户被禁用
 * 一律 HTTP 401 + JSON-RPC error(-32001)；权限不足返回 error(-32003)。
 *
 * 端点：POST /mcp（main.ts 中 setGlobalPrefix 已通过 exclude 排除 api 前缀，外部直连 /mcp）。
 */
@ApiTags('MCP - 对外接入')
@Controller('mcp')
export class McpExternalController {
  private readonly logger = new Logger(McpExternalController.name)

  constructor(
    private readonly mcpCredentialService: McpCredentialService,
    private readonly authContext: McpAuthContextService,
    private readonly catalog: McpToolCatalogService,
    private readonly dsMcp: DsMcpService,
    private readonly netdisk: NetDiskManageService,
    private readonly minio: MinioService,
    private readonly toolOcr: ToolOcrService,
    private readonly toolSpeechTranscribe: ToolSpeechTranscribeService,
    private readonly toolVideoFrame: ToolVideoFrameService,
    private readonly referenceData: ToolBusinessReferenceDataService,
  ) {}

  /** 对外暴露的工具清单：内置工具 + 当前身份有权使用的网盘工具 + 当前身份有权的数据源能力 */
  private async getManifest(context: McpAuthContext): Promise<McpToolDescriptor[]> {
    return this.catalog.listTools(context)
  }

  /** 从请求头取 Bearer 密钥 */
  private extractBearer(req: FastifyRequest): string | null {
    const auth = req.headers.authorization ?? req.headers.Authorization
    if (typeof auth !== 'string')
      return null
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    return match ? match[1].trim() : null
  }

  /**
   * 对外统一 MCP 端点：POST /mcp（无全局 api 前缀）。
   * 所有请求先鉴权，失败统一 401；成功按 method 分发。
   */
  @Public()
  @Bypass() // 外部 MCP 客户端直接读 JSON-RPC 响应体，必须跳过全局 ResOp 包装
  @Timeout(660_000) // 转录/抽帧最长 600s + 余量，覆盖全局 15s
  @Post()
  @ApiOperation({ summary: '对外统一 MCP 端点（OCR/转录/抽帧/网盘工具，Bearer 密钥鉴权）' })
  async mcp(
    @Body() body: JsonRpcRequest | JsonRpcRequest[],
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    // MCP 批量请求当前客户端不会发送；按整体非法处理，保持行为可预期
    if (Array.isArray(body))
      return res.status(HttpStatus.OK).send(this.fail(null, -32600, 'invalid request: batch is not supported'))

    // ── 鉴权 ──
    const secret = this.extractBearer(req)
    const uid = secret ? await this.mcpCredentialService.verify(secret) : null
    const context = uid === null ? null : await this.authContext.resolve(uid)
    if (!context) {
      // 认证失败记 failed 日志（uid 未知按 0 记）
      const detail = uid === null
        ? 'unauthorized: invalid or expired mcp secret'
        : 'unauthorized: user not found or disabled'
      await this.mcpCredentialService.logUsage(uid ?? 0, 'external_call', 'failed', detail)
      return res.status(HttpStatus.UNAUTHORIZED).send(
        this.fail(body?.id ?? null, AUTH_ERROR_CODE, detail),
      )
    }

    const result = await this.dispatch(context, body)
    return res.status(HttpStatus.OK).send(result)
  }

  private async dispatch(context: McpAuthContext, body: JsonRpcRequest): Promise<Record<string, unknown>> {
    const { id, method, params } = body ?? {}
    if (typeof method !== 'string' || method === '') {
      return this.fail(id ?? null, -32600, 'invalid request: missing method')
    }

    switch (method) {
      case 'initialize':
        return this.reply(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'ai-sec-mcp', version: '1.0.0' },
        })

      // 无状态模式：通知无响应体要求，返回空 result 即可
      case 'notifications/initialized':
      case 'initialized':
        return this.reply(id, {})

      case 'tools/list':
        return this.reply(id, { tools: await this.getManifest(context) })

      case 'tools/call':
        return await this.toolsCall(context, id, params)

      default:
        return this.fail(id ?? null, -32601, `method not found: ${method}`)
    }
  }

  private async toolsCall(
    context: McpAuthContext,
    id: string | number | undefined,
    params: Record<string, unknown> | undefined,
  ): Promise<Record<string, unknown>> {
    const name = typeof params?.name === 'string' ? params.name : ''
    if (name === '')
      return this.fail(id ?? null, -32602, 'unknown tool: (missing name)')
    const args = (params?.arguments ?? {}) as Record<string, unknown>

    // ── 网盘工具：先校验菜单权限，再交给网盘 service（其内部还有文件级 ACL） ──
    if (NETDISK_TOOL_NAMES.has(name)) {
      if (!canUseTool(name, context.user.roles, context.permissions))
        return this.fail(id ?? null, MCP_PERMISSION_DENIED_CODE, `permission denied: ${name} is not allowed for current user`)
      return name === MCP_NETDISK_LIST_FILES
        ? await this.listFiles(context, id, args)
        : await this.getDownloadUrl(context, id, args)
    }

    // ── 数据源能力（DS-*）：admin 不短路，按实时授权校验后交统一执行器 ──
    if (name.startsWith(DS_TOOL_PREFIX)) {
      const capabilityCode = name.slice(DS_TOOL_PREFIX.length)
      try {
        const output = await this.dsMcp.callTool(capabilityCode, context.roleIds, args)
        // 未授权返回 null（区别于执行失败）
        if (output === false)
          return this.fail(id ?? null, MCP_PERMISSION_DENIED_CODE, `permission denied: ${name} is not allowed for current user`)
        await this.mcpCredentialService.logUsage(context.user.uid, name, 'success', 'external mcp call ok')
        return this.success(id, output)
      }
      catch (error) {
        return await this.toolFailure(context.user.uid, id, name, error)
      }
    }

    // ── 内置工具：保持 object_key 必填校验 ──
    if (typeof args.object_key !== 'string' || args.object_key.length < 4 || args.object_key.length > 1024)
      return this.fail(id ?? null, -32602, 'invalid arguments: object_key must be a string (4..1024)')

    // 业务归属标识（可选，tool-ocr 不支持）
    const business_scope = typeof args.business_scope === 'string' ? args.business_scope : undefined
    const business_id = typeof args.business_id === 'string' ? args.business_id : undefined
    const passthroughBusiness = name === 'parse_document'
      ? {}
      : { business_scope, business_id }

    try {
      let output: object
      switch (name) {
        case 'parse_document':
          output = await this.toolOcr.parseDocument(args.object_key)
          break
        case 'transcribe_media':
          output = await this.toolSpeechTranscribe.transcribeMedia(args.object_key, passthroughBusiness)
          break
        case 'extract_frames':
          output = await this.toolVideoFrame.extractFrames(args.object_key, passthroughBusiness)
          break
        default:
          return this.fail(id ?? null, -32602, `unknown tool: ${name}`)
      }
      // 调用成功后记录使用日志
      await this.mcpCredentialService.logUsage(context.user.uid, name, 'success', 'external mcp call ok')
      return this.success(id, output)
    }
    catch (error) {
      return await this.toolFailure(context.user.uid, id, name, error)
    }
  }

  /** 数据源工具：参数校验与查询由 ToolBusinessReferenceDataService 统一实现，这里只补鉴权与审计 */
  private async callReferenceData(
    context: McpAuthContext,
    id: string | number | undefined,
    name: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const result = await this.referenceData.call(name, args)
    if (result.status === 'error') {
      if (result.kind === 'invalid-arguments')
        return this.fail(id ?? null, -32602, result.message)
      return await this.toolFailure(context.user.uid, id, name, new Error(result.message))
    }
    await this.mcpCredentialService.logUsage(context.user.uid, name, 'success', 'external mcp call ok')
    return this.success(id, result.output)
  }

  /** 网盘：列出当前用户可见的文件与目录 */
  private async listFiles(
    context: McpAuthContext,
    id: string | number | undefined,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
    const marker = typeof args.marker === 'string' ? args.marker : ''
    const keyword = typeof args.keyword === 'string' ? args.keyword.trim() : ''

    if (marker.length > MAX_MARKER_LENGTH)
      return this.fail(id ?? null, -32602, `invalid arguments: marker must be at most ${MAX_MARKER_LENGTH} characters`)
    if (keyword.length > MAX_KEYWORD_LENGTH || keyword.includes('/'))
      return this.fail(id ?? null, -32602, `invalid arguments: keyword must be a name fragment (<= ${MAX_KEYWORD_LENGTH} chars, no "/")`)

    const normalized = this.normalizeDirPath(rawPath)
    if (normalized === null)
      return this.fail(id ?? null, -32602, 'invalid arguments: path must be a relative directory path (no leading "/", no "." or ".." segments)')

    try {
      const result = await this.netdisk.getFileList(normalized, marker, keyword, context.user)
      const output = {
        path: normalized,
        list: result.list.map(item => this.toListItem(item, normalized, keyword !== '')),
        marker: result.marker ?? null,
      }
      await this.mcpCredentialService.logUsage(context.user.uid, MCP_NETDISK_LIST_FILES, 'success', 'external mcp call ok')
      return this.success(id, output)
    }
    catch (error) {
      return await this.toolFailure(context.user.uid, id, MCP_NETDISK_LIST_FILES, error)
    }
  }

  /** 网盘：获取单文件下载地址 */
  private async getDownloadUrl(
    context: McpAuthContext,
    id: string | number | undefined,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
    const path = this.normalizeFilePath(rawPath)
    if (path === null)
      return this.fail(id ?? null, -32602, 'invalid arguments: path must be a relative file path (no leading "/", no trailing "/", no "." or ".." segments)')

    try {
      const url = await this.netdisk.getDownloadLink(path, context.user)
      const ttl = this.minio.downloadUrlTtlSeconds
      const output = {
        path,
        url,
        permanent: ttl === null,
        expiresInSeconds: ttl,
      }
      // 使用日志只记元信息，绝不记录下载地址
      await this.mcpCredentialService.logUsage(context.user.uid, MCP_NETDISK_DOWNLOAD_URL, 'success', 'external mcp call ok')
      return this.success(id, output)
    }
    catch (error) {
      return await this.toolFailure(context.user.uid, id, MCP_NETDISK_DOWNLOAD_URL, error)
    }
  }

  /**
   * 是否含控制字符（\u0000-\u001f）。用字符码点判断，避免在正则字面量里写控制字符（no-control-regex）。
   */
  private hasControlCharacters(raw: string): boolean {
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i)
      if (code < 0x20)
        return true
    }
    return false
  }

  /**
   * 目录路径规范化：允许空串（根目录），统一补结尾 /。
   * 返回 null 表示非法（绝对路径、含控制字符、含 . / .. 段）。
   */
  private normalizeDirPath(raw: string): string | null {
    if (raw.length > MAX_PATH_LENGTH || this.hasControlCharacters(raw))
      return null
    const trimmed = raw.replace(/^\/+/, '').replace(/\/+$/, '')
    if (trimmed === '')
      return ''
    const segments = trimmed.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..'))
      return null
    return `${trimmed}/`
  }

  /** 文件路径规范化：不允许空串、目录形式或绝对路径 */
  private normalizeFilePath(raw: string): string | null {
    if (raw.length > MAX_PATH_LENGTH || this.hasControlCharacters(raw))
      return null
    if (raw.endsWith('/'))
      return null
    const trimmed = raw.replace(/^\/+/, '')
    if (trimmed === '')
      return null
    const segments = trimmed.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..'))
      return null
    return trimmed
  }

  /** 列表项补齐 service 未返回的完整相对路径，便于模型直接串联下载工具 */
  private toListItem(item: SFileInfo, prefix: string, searching: boolean) {
    const base = searching
      ? (item.belongTo ? `${item.belongTo}/` : '')
      : prefix
    return {
      name: item.name,
      path: item.type === 'dir' ? `${base + item.name}/` : base + item.name,
      type: item.type,
      ...(item.fsize !== undefined ? { size: Number(item.fsize) } : {}),
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
      ...(item.putTime
        ? { putTime: item.putTime instanceof Date ? item.putTime.toISOString() : item.putTime }
        : {}),
      ...(item.uploader ? { uploader: item.uploader } : {}),
    }
  }

  private success(id: string | number | undefined, output: object): Record<string, unknown> {
    return this.reply(id, {
      content: [{ type: 'text', text: JSON.stringify(output) }],
      structuredContent: output,
      isError: false,
    })
  }

  /** 业务失败：走 isError 通道回给客户端，并落一条 failed 使用日志 */
  private async toolFailure(
    uid: number,
    id: string | number | undefined,
    name: string,
    error: unknown,
  ): Promise<Record<string, unknown>> {
    const message = error instanceof Error ? error.message : String(error)
    this.logger.warn(`external mcp tool ${name} failed: ${message}`)
    await this.mcpCredentialService.logUsage(uid, name, 'failed', message.slice(0, 200))
    const labelMap: Record<string, string> = {
      parse_document: 'OCR 解析',
      transcribe_media: '语音转录',
      extract_frames: '视频抽帧',
      [MCP_NETDISK_LIST_FILES]: '文件列表查询',
      [MCP_NETDISK_DOWNLOAD_URL]: '下载地址获取',
      [MCP_BUSINESS_REFERENCE_DATA_SCHEMA]: '数据源表头发现',
      [MCP_BUSINESS_REFERENCE_DATA_LOOKUP]: '数据源批量取数',
      [MCP_BUSINESS_REFERENCE_DATA_ROWS]: '数据源整表读取',
    }
    return this.reply(id, {
      content: [{ type: 'text', text: `${labelMap[name] ?? '工具'}失败：${message}` }],
      isError: true,
    })
  }

  private reply(id: string | number | undefined, result: unknown): Record<string, unknown> {
    return { jsonrpc: '2.0', ...(id === undefined ? {} : { id }), result }
  }

  private fail(id: string | number | null, code: number, message: string): Record<string, unknown> {
    return { jsonrpc: '2.0', id, error: { code, message } }
  }
}
