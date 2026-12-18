import type { Readable } from 'node:stream'

import type { ArtifactBusinessRef } from './artifact-paths'

import type { BuiltinToolDescriptor } from './tool-ocr.service'

import { Inject, Injectable, Logger } from '@nestjs/common'
import { IPiToolsConfig, PiToolsConfig } from '~/config'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { normalizeBusinessSegment, transcriptJsonKey, transcriptReuseDir, transcriptTxtKey } from './artifact-paths'

/** tools/call 的结构化输出 */
export interface TranscribeOutput {
  /** 转录纯文本（所有 segment 拼接） */
  text: string
  /** 带时间戳的分段结果 */
  segments: Array<{ start: number, end: number, text: string }>
  /** 媒体类型（video / audio） */
  media_type: string
  /** 任务 ID（来自转录服务） */
  task_id: string
  /** 转写全文 txt 的 MinIO 对象键（未写入时为 null） */
  txt_object_key: string | null
}

interface FetchedFile {
  fileName: string
  extension: string
  buffer: Buffer
}

/** 转录服务上传响应 */
interface UploadResponse {
  id: string
  status: string
  title: string
  created_at: string
}

/** 转录服务状态查询响应 */
interface StatusResponse {
  id: string
  status: string
  title?: string | null
  created_at: string
  output_dir?: string | null
  error?: string | null
  progress?: number | null
  step?: string | null
  step_msg?: string | null
  media_type?: string | null
  transcript?: { segments?: Array<{ start: number, end: number, text: string }> } | null
}

/** 允许的媒体扩展名（与 speech-transcribe-service config 对齐） */
const ALLOWED_EXTS = new Set([
  '.mp4',
  '.avi',
  '.mov',
  '.mkv',
  '.flv',
  '.wmv',
  '.webm',
  '.m4v',
  '.mp3',
  '.wav',
  '.flac',
  '.aac',
  '.ogg',
  '.m4a',
  '.wma',
  '.amr',
  '.opus',
])

const UNSAFE_PATH_CHARS = /[<>:"|?*]/

/**
 * 内置工具 tool-speech-transcribe：语音转录（包装 speech-transcribe-service）。
 *
 * 链路：沙箱模型 → 控制面代理 → 本服务的 MCP 端点；
 * 适配层从 MinIO 代取媒体文件 → 上传到转录服务 → 轮询任务状态 → 返回转录结果。
 * 凭据（MinIO/转录服务地址）只存在于控制面进程，不进沙箱。
 */
@Injectable()
export class ToolSpeechTranscribeService {
  private readonly logger = new Logger(ToolSpeechTranscribeService.name)

  constructor(
    private readonly minio: MinioService,
    @Inject(PiToolsConfig.KEY) private readonly config: IPiToolsConfig,
  ) {}

  manifest(): BuiltinToolDescriptor[] {
    return [{
      name: 'transcribe_media',
      title: '语音转录（视频/音频 → 文本）',
      description: `对上传到平台网盘的视频或音频文件做语音转录，返回带时间戳的文本分段。

适用场景：需要从课堂录像、录音等媒体文件中提取语音内容时调用本工具。
支持视频格式：mp4/avi/mov/mkv/flv/wmv/webm/m4v
支持音频格式：mp3/wav/flac/aac/ogg/m4a/wma/amr/opus

参数：
  - object_key（string）：对象存储键，来自任务说明，形如 "netdisk/xxx.mp4"。
  - business_scope（string，可选）：业务归属标识（如 "teaching"），与 business_id 配套使用。
  - business_id（string，可选）：业务实体 ID（如测评任务 ID），产物归档到该业务名下。

说明：携带 business_scope/business_id 时，转写 txt 会归档到业务目录（netdisk/transcripts/{business_scope}/{business_id}/transcript.txt）；未携带时落到工具自己的目录（netdisk/transcripts/{转写任务id}/transcript.txt）。任务说明中明确给出业务标识时请务必原样传入。

返回 JSON 结构：
  { "text": string,          // 转录纯文本（所有分段拼接）
    "segments": [             // 带时间戳的分段数组
      { "start": number, "end": number, "text": string }
    ],
    "media_type": string,     // 媒体类型（video / audio）
    "task_id": string,        // 转录服务任务 ID
    "txt_object_key": string } // 转写全文 txt 的 MinIO 对象键（上传失败时为 null）

错误处理：
  - 文件超过大小上限：提示需压缩后重新上传
  - 不支持的媒体格式：明确列出支持的类型
  - 对象不存在或无权访问：检查 object_key 是否与任务一致
  - 转录超时/服务不可达：可稍后重试一次`,
      inputSchema: {
        type: 'object',
        properties: {
          object_key: {
            type: 'string',
            minLength: 4,
            maxLength: 1024,
            description: '待转录的媒体文件对象存储键（任务说明中给出，形如 netdisk/xxx.mp4）',
          },
          business_scope: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
            description: '业务归属标识（可选，如 "teaching"），任务说明中给出时必须原样传入',
          },
          business_id: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
            description: '业务实体 ID（可选，与 business_scope 配套，如测评任务 ID），任务说明中给出时必须原样传入',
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

  async transcribeMedia(
    objectKey: string,
    business: ArtifactBusinessRef = {},
  ): Promise<TranscribeOutput> {
    // 复用检查：携带业务标识且产物目录已有完整转写产物时，直接组装返回，不打转录服务。
    // 命中标准（2026-11-05 定稿）：transcript.json 存在且可解析即命中（json 为最后一笔写入）。
    const resolved = this.resolveBusiness(business)
    if (resolved) {
      const reused = await this.tryReuseTranscript(resolved)
      if (reused)
        return reused
    }

    const file = await this.fetchObject(objectKey)
    if (!ALLOWED_EXTS.has(file.extension)) {
      throw new Error(`不支持的媒体类型 ${file.extension || '(无扩展名)'}。支持视频（mp4/avi/mov/mkv/flv/wmv/webm/m4v）与音频（mp3/wav/flac/aac/ogg/m4a/wma/amr/opus）。`)
    }

    const taskId = await this.submitTask(file)
    const output = await this.pollTask(taskId)

    // 转写 txt：携带业务标识时归档到业务目录（netdisk/transcripts/{scope}/{id}/），
    // 否则回退纯工具域目录（netdisk/transcripts/{转写任务id}/）。模板见 artifact-paths.ts。
    const txtObjectKey = await this.uploadTranscriptTxt(taskId, output.segments, this.resolveBusiness(business), output.media_type)

    return { ...output, txt_object_key: txtObjectKey }
  }

  /**
   * 复用检查：按业务目录列桶，transcript.json 存在且可解析 → 组装与首次调用同构的返回值。
   * 旧格式（仅 txt 无 json）不命中：无 segments 数值，无法同构返回，重新转录。
   * 列桶/解析任一异常均视为未命中，回退正常转录流程（复用是优化不是硬依赖）。
   */
  private async tryReuseTranscript(business: { scope: string, id: string }): Promise<TranscribeOutput | null> {
    const dir = transcriptReuseDir(business)
    try {
      const page = await this.minio.listPage(`${dir}/`, { maxKeys: 100 })
      const hasJson = page.objects.some(o => o.key === `${dir}/transcript.json`)
      if (!hasJson)
        return null

      const jsonKey = `${dir}/transcript.json`
      const buffer = await this.minio.getBuffer(jsonKey)
      const parsed = JSON.parse(buffer.toString('utf8')) as {
        segments?: Array<{ start?: unknown, end?: unknown, text?: unknown }>
        media_type?: unknown
        task_id?: unknown
      }
      if (!Array.isArray(parsed.segments) || parsed.segments.length === 0)
        return null
      const segments = parsed.segments.map((s) => {
        const text = typeof s?.text === 'string' ? s.text : ''
        return {
          start: typeof s?.start === 'number' ? s.start : 0,
          end: typeof s?.end === 'number' ? s.end : (typeof s?.start === 'number' ? s.start : 0),
          text,
        }
      }).filter(s => s.text.trim().length > 0)
      if (segments.length === 0)
        return null

      const taskId = typeof parsed.task_id === 'string' && parsed.task_id ? parsed.task_id : dir.split('/').pop() || 'reused'
      this.logger.log(`转写产物复用命中：${jsonKey}（${segments.length} 段），跳过转录服务调用`)
      return {
        text: segments.map(s => s.text).join(''),
        segments,
        media_type: typeof parsed.media_type === 'string' ? parsed.media_type : 'unknown',
        task_id: taskId,
        txt_object_key: `${dir}/transcript.txt`,
      }
    }
    catch (error) {
      this.logger.warn(`转写产物复用检查失败（${dir}/）：${error instanceof Error ? error.message : String(error)}，回退重新转录`)
      return null
    }
  }

  /**
   * 业务标识归一化：scope/id 同时合法才生效（部分传入视为未传，回退纯工具域目录）。
   * 合法规则见 artifact-paths.normalizeBusinessSegment（字符白名单防路径穿越，非业务校验）。
   */
  private resolveBusiness(business: ArtifactBusinessRef): { scope: string, id: string } | null {
    const scope = normalizeBusinessSegment(business.business_scope)
    const id = normalizeBusinessSegment(business.business_id)
    if (scope && id)
      return { scope, id }
    if (business.business_scope !== undefined || business.business_id !== undefined) {
      // 部分传入或非法：记日志便于排障，按未传处理
      this.logger.warn(
        `转录工具收到不完整的业务标识（scope=${JSON.stringify(business.business_scope) ?? 'undefined'}, id=${JSON.stringify(business.business_id) ?? 'undefined'}），回退纯工具域目录`,
      )
    }
    return null
  }

  /**
   * 生成带时间戳分段的转写 txt 与 transcript.json 并上传 MinIO。
   * txt：人类可读格式 `[mm:ss] 文本行`，与 segments 时间轴对应；
   * json：segments 完整数值（start/end/text），复用检查时据此同构还原（见 tryReuseTranscript）。
   * 任一上传失败不阻断主流程（转写结果仍在 run.result 中可见）；json 失败仅失去复用能力。
   */
  private async uploadTranscriptTxt(
    taskId: string,
    segments: Array<{ start: number, end: number, text: string }>,
    business: { scope: string, id: string } | null,
    mediaType?: string,
  ): Promise<string | null> {
    const content = segments
      .map(s => `[${this.formatTimestamp(s.start)}] ${s.text.trim()}`)
      .join('\n')
    if (!content)
      return null

    const txtKey = transcriptTxtKey(business, taskId)
    const jsonKey = transcriptJsonKey(business, taskId)
    const jsonContent = JSON.stringify({
      task_id: taskId,
      media_type: mediaType ?? 'unknown',
      segments,
    })

    try {
      await this.minio.put(txtKey, Buffer.from(content, 'utf8'), content.length, {
        contentType: 'text/plain; charset=utf-8',
      })
      this.logger.log(`转写 txt 已上传到 MinIO：${txtKey}（${segments.length} 段）`)
    }
    catch (error) {
      this.logger.warn(`转写 txt 上传失败（${txtKey}）：${error instanceof Error ? error.message : String(error)}`)
      return null
    }

    try {
      await this.minio.put(jsonKey, Buffer.from(jsonContent, 'utf8'), jsonContent.length, {
        contentType: 'application/json',
      })
    }
    catch (error) {
      // json 仅服务复用检查，失败不影响本次交付
      this.logger.warn(`transcript.json 上传失败（${jsonKey}，仅影响后续复用）：${error instanceof Error ? error.message : String(error)}`)
    }
    return txtKey
  }

  /** 秒 → mm:ss（超过 1 小时用 h:mm:ss） */
  private formatTimestamp(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    const mm = String(m).padStart(2, '0')
    const ss = String(s).padStart(2, '0')
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
  }

  /**
   * MinIO 代取：键前缀白名单 + 路径安全 + 大小上限（与 tool-ocr 对齐）。
   */
  private async fetchObject(objectKey: string): Promise<FetchedFile> {
    const { keyPrefix, maxFileBytes } = this.config.speechTranscribe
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
   * 提交转录任务：POST /api/transcribe/upload（multipart）。
   */
  private async submitTask(file: FetchedFile): Promise<string> {
    const { baseUrl, timeoutMs } = this.config.speechTranscribe
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(file.buffer)]), encodeURIComponent(file.fileName))

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 60_000))
    let response: globalThis.Response
    try {
      response = await fetch(`${baseUrl}/api/transcribe/upload`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      })
    }
    catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`转录服务上传超时（${Math.round(Math.min(timeoutMs, 60_000) / 1000)}s）。`)
      }
      throw new Error(`转录服务不可达（${baseUrl}）：${error instanceof Error ? error.message : String(error)}`)
    }
    finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`转录服务返回 HTTP ${response.status}：${body || '上传失败'}`)
    }
    const data = await response.json() as UploadResponse
    if (!data.id) {
      throw new Error(`转录服务未返回任务 ID：${JSON.stringify(data)}`)
    }
    this.logger.log(`转录任务已提交：${data.id}（${file.fileName}）`)
    return data.id
  }

  /**
   * 轮询任务状态：GET /api/transcribe/{id}，直到 done/error/超时。
   */
  private async pollTask(taskId: string): Promise<TranscribeOutput> {
    const { baseUrl, timeoutMs, pollIntervalMs } = this.config.speechTranscribe
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      await this.sleep(pollIntervalMs)

      let response: globalThis.Response
      try {
        response = await fetch(`${baseUrl}/api/transcribe/${encodeURIComponent(taskId)}`)
      }
      catch (error) {
        this.logger.warn(`轮询转录任务 ${taskId} 失败：${error instanceof Error ? error.message : String(error)}`)
        continue
      }

      if (!response.ok) {
        this.logger.warn(`轮询转录任务 ${taskId} 返回 HTTP ${response.status}`)
        continue
      }

      const data = await response.json() as StatusResponse

      if (data.status === 'done') {
        const segments = data.transcript?.segments ?? []
        if (segments.length === 0) {
          throw new Error('转录完成但未返回任何文本分段，请确认媒体文件中包含有效音频。')
        }
        const text = segments.map(s => s.text).join('')
        this.logger.log(`转录任务 ${taskId} 完成：${segments.length} 段`)
        return {
          text,
          segments,
          media_type: data.media_type ?? 'unknown',
          task_id: taskId,
          txt_object_key: null, // txt 键在 transcribeMedia 主流程上传后回填
        }
      }

      if (data.status === 'error') {
        throw new Error(`转录失败：${data.error || data.step_msg || '未知错误'}`)
      }

      // pending / running：继续轮询
      this.logger.debug(`转录任务 ${taskId} 状态：${data.status}（${data.step ?? ''} ${data.progress ?? 0}%）`)
    }

    throw new Error(`转录超时（${Math.round(timeoutMs / 1000)}s），任务 ${taskId} 仍在处理中。可稍后重试。`)
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}
