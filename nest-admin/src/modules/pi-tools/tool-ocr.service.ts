import type { Readable } from 'node:stream'

import { Inject, Injectable, Logger } from '@nestjs/common'

import { IPiToolsConfig, PiToolsConfig } from '~/config'
import { MinioService } from '~/modules/netdisk/storage/minio.service'

/** MCP tools/list 条目（与 pi-catalog 工具描述形态一致） */
export interface BuiltinToolDescriptor {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: Record<string, unknown>
}

/** tools/call 的结构化输出（同时以 text 形式返回给模型） */
export interface OcrParseOutput {
  /** OCR 识别文本（markdown 格式，多页已拼接） */
  text: string
  /** 页数 */
  page_num: number
  /** 文件类型（如 .png） */
  file_type: string
  /** OXR 纯解析耗时（毫秒） */
  processing_time_ms: number
}

interface FetchedFile {
  fileName: string
  /** 扩展名（小写，含点；未知时为空串） */
  extension: string
  buffer: Buffer
}

interface OxrEnvelope {
  code: number
  message: string
  data: {
    error?: string | null
    result?: { outputs?: { markdown?: unknown } }
    metadata?: { page_num?: unknown, file_type?: unknown, processing_time_ms?: unknown }
  } | null
}

/** OXR 支持的输入类型；其余类型提前拒绝，给出可操作的错误信息 */
const SUPPORTED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.bmp', '.tif', '.tiff'])

const UNSAFE_PATH_CHARS = /[<>:"|?*]/

/**
 * 内置工具 tool-ocr：药单/文档图片解析（原 tools/tool-ocr 独立服务收编而来）。
 *
 * 链路不变：沙箱模型 → 控制面代理（PiToolProxyService）→ 本服务的 MCP 端点；
 * 凭据（MinIO/OXR）只存在于控制面进程，不进沙箱。适配逻辑与原实现逐行对齐：
 *   object_key 白名单校验 → MinIO 代取 → OXR /v1/parse/sync → 结果组装。
 */
@Injectable()
export class ToolOcrService {
  private readonly logger = new Logger(ToolOcrService.name)

  constructor(
    private readonly minio: MinioService,
    @Inject(PiToolsConfig.KEY) private readonly config: IPiToolsConfig,
  ) {}

  /** 工具清单：暴露给模型的唯一入口描述 */
  manifest(): BuiltinToolDescriptor[] {
    return [{
      name: 'parse_document',
      title: '解析文档图片（OCR）',
      description: `对上传到平台网盘的文档图片或 PDF 做文字识别，返回识别出的文本内容。

适用场景：需要从图片（药单/处方/票据/扫描件）中读取文字时调用本工具。
不适用：文件本身已是文本格式（txt/json 等）时不要调用，直接按任务处理。

参数：
  - object_key（string）：对象存储键，来自任务说明，形如 "netdisk/xxx.png"。

返回 JSON 结构：
  { "text": string,          // OCR 识别文本（markdown 格式，多页已拼接）
    "page_num": number,      // 页数
    "file_type": string,     // 文件扩展名
    "processing_time_ms": number }  // OXR 纯解析耗时（毫秒）

错误处理：
  - 文件超过 2 MiB：提示需压缩后重新上传
  - 不支持的文件类型（非图片/PDF）：明确列出支持的类型
  - 对象不存在或无权访问：检查 object_key 是否与任务一致
  - OXR 超时/不可达：可稍后重试一次`,
      inputSchema: {
        type: 'object',
        properties: {
          object_key: {
            type: 'string',
            minLength: 4,
            maxLength: 1024,
            description: '待解析文件的对象存储键（任务说明中给出，形如 netdisk/xxx.png）',
          },
        },
        required: ['object_key'],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    }]
  }

  async parseDocument(objectKey: string): Promise<OcrParseOutput> {
    const file = await this.fetchObject(objectKey)
    return await this.parseWithOxr(file)
  }

  /**
   * MinIO 代取：键前缀白名单 + 路径安全 + 大小上限（与平台资源授权模型对齐）。
   */
  private async fetchObject(objectKey: string): Promise<FetchedFile> {
    const { keyPrefix, maxFileBytes } = this.config.ocr
    if (!objectKey.startsWith(keyPrefix)) {
      throw new Error(`object_key 必须以 ${keyPrefix} 开头（当前值：${objectKey}）。仅允许访问平台网盘域内的文件。`)
    }
    const path = objectKey.slice(keyPrefix.length)
    const segments = path.split('/')
    if (
      path.length === 0
      || path.length > 1024
      || segments.some(segment => segment === '' || segment === '.' || segment === '..')
      || [...path].some(ch => ch.charCodeAt(0) < 0x20 || ch === '\\')
      || UNSAFE_PATH_CHARS.test(path)
    ) {
      throw new Error(`object_key 路径非法：${objectKey}`)
    }

    let stream: Readable
    try {
      stream = await this.minio.getObject(objectKey)
    }
    catch {
      throw new Error(`对象不存在或不可读：${objectKey}`)
    }
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Buffer))
    }
    const buffer = Buffer.concat(chunks)
    if (buffer.length === 0) {
      throw new Error(`对象内容为空：${objectKey}`)
    }
    if (buffer.length > maxFileBytes) {
      throw new Error(`文件 ${(buffer.length / 1024 / 1024).toFixed(2)} MiB，超过 ${(maxFileBytes / 1024 / 1024).toFixed(0)} MiB 上限，请压缩后重新上传。`)
    }

    const fileName = objectKey.split('/').pop() ?? objectKey
    const dot = fileName.lastIndexOf('.')
    const extension = dot >= 0 ? fileName.slice(dot).toLowerCase() : ''
    return { fileName, extension, buffer }
  }

  /**
   * OXR 解析：POST /v1/parse/sync（multipart），信封见《OXR 接口文档》。
   */
  private async parseWithOxr(file: FetchedFile): Promise<OcrParseOutput> {
    if (!SUPPORTED_EXTENSIONS.has(file.extension)) {
      throw new Error(`不支持的文件类型 ${file.extension || '(无扩展名)'}。OXR 仅支持图片（png/jpg/jpeg/webp/bmp/tif）与 PDF。`)
    }

    const { baseUrl, apiKey, timeoutMs } = this.config.ocr
    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)]),
      encodeURIComponent(file.fileName),
    )
    form.append('api_key', apiKey)
    form.append('output_formats', 'markdown')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: globalThis.Response
    try {
      response = await fetch(`${baseUrl}/v1/parse/sync`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      })
    }
    catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`OXR 解析超时（${Math.round(timeoutMs / 1000)}s）。服务可能仍在冷启动或排队，请稍后重试。`)
      }
      throw new Error(`OXR 服务不可达（${baseUrl}）：${error instanceof Error ? error.message : String(error)}`)
    }
    finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      throw new Error(`OXR 返回 HTTP ${response.status}，请检查文件是否损坏。`)
    }
    const envelope = await response.json() as OxrEnvelope
    if (envelope.code !== 0 || !envelope.data) {
      throw new Error(`OCR 解析失败（code ${envelope.code}）：${envelope.message}`)
    }
    const markdown = envelope.data.result?.outputs?.markdown
    if (typeof markdown !== 'string' || markdown.length === 0) {
      throw new Error(
        `OCR 未返回识别文本${envelope.data.error ? `：${envelope.data.error}` : '，请确认图片清晰度后重试'}`,
      )
    }
    const metadata = envelope.data.metadata ?? {}
    return {
      text: markdown,
      page_num: Number(metadata.page_num) || 1,
      file_type: typeof metadata.file_type === 'string' ? metadata.file_type : file.extension,
      processing_time_ms: Number(metadata.processing_time_ms) || 0,
    }
  }
}
