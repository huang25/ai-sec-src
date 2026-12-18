import type { Readable } from 'node:stream'

import type { ArtifactBusinessRef } from './artifact-paths'

import type { BuiltinToolDescriptor } from './tool-ocr.service'

import { inflateRawSync } from 'node:zlib'

import { Inject, Injectable, Logger } from '@nestjs/common'
import { IPiToolsConfig, PiToolsConfig } from '~/config'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { frameOutputDir, frameReuseDir, normalizeBusinessSegment } from './artifact-paths'

/** tools/call 的结构化输出 */
export interface FrameExtractionOutput {
  /** 任务 ID（来自抽帧服务） */
  task_id: string
  /** 单帧图片数量 */
  frame_count: number
  /** 3×3 拼图数量 */
  grid_count: number
  /** 帧信息数组（含 MinIO object_key） */
  frames: Array<{
    file: string
    timestamp_sec: number
    timestamp: string
    selection_reason: string
    /** MinIO 对象键，可用于访问该帧图片 */
    object_key: string
  }>
  /** 拼图信息数组（含 MinIO object_key） */
  grids: Array<{
    file: string
    object_key: string
  }>
  /** frames.json 的 MinIO 对象键 */
  frames_json_key: string
}

interface FetchedFile {
  fileName: string
  extension: string
  buffer: Buffer
}

/** 抽帧服务上传响应 */
interface UploadResponse {
  id: string
  status: string
  title: string
  created_at: string
}

/** 抽帧服务状态查询响应 */
interface StatusResponse {
  id: string
  status: string
  title?: string | null
  error?: string | null
  progress?: number | null
  frames?: { frames: number, grids: number, files: string[] } | null
}

/** frames.json 中的单帧条目 */
interface FrameEntry {
  file: string
  timestamp_sec: number
  timestamp: string
  selection_reason: string
}

/** 支持的视频扩展名 */
const SUPPORTED_VIDEO_EXTS = new Set(['.mp4', '.avi', '.mov', '.mkv', '.flv', '.wmv', '.webm', '.m4v'])

const UNSAFE_PATH_CHARS = /[<>:"|?*]/

/**
 * 内置工具 tool-video-frame：视频抽帧（包装 video-frame-service）。
 *
 * 链路：沙箱模型 → 控制面代理 → 本服务的 MCP 端点；
 * 凭据（MinIO / 抽帧服务地址）只存在于控制面进程，不进沙箱。
 *   object_key 白名单校验 → MinIO 代取 → 上传到 video-frame-service → 轮询 →
 *   下载 zip 产物 → 解压 → 上传图片到 MinIO → 返回带 object_key 的结果。
 */
@Injectable()
export class ToolVideoFrameService {
  private readonly logger = new Logger(ToolVideoFrameService.name)

  constructor(
    private readonly minio: MinioService,
    @Inject(PiToolsConfig.KEY) private readonly config: IPiToolsConfig,
  ) {}

  /** 工具清单：暴露给模型的唯一入口描述 */
  manifest(): BuiltinToolDescriptor[] {
    return [{
      name: 'extract_frames',
      title: '视频抽帧',
      description: `对上传到平台网盘的视频做智能抽帧，返回关键帧图片和 3×3 拼图。

适用场景：需要从课堂录像、教学视频中提取关键画面进行分析时调用本工具。
不适用：纯音频文件不要调用（抽帧只处理视频）。

参数：
  - object_key（string）：对象存储键，来自任务说明，形如 "netdisk/xxx.mp4"。
  - business_scope（string，可选）：业务归属标识（如 "teaching"），与 business_id 配套使用。
  - business_id（string，可选）：业务实体 ID（如测评任务 ID），产物归档到该业务名下。

说明：携带 business_scope/business_id 时，抽帧产物归档到业务目录（netdisk/video-frames/{business_scope}/{business_id}/{抽帧任务id}/...）；未携带时落到工具自己的目录（netdisk/video-frames/{抽帧任务id}/...）。任务说明中明确给出业务标识时请务必原样传入。

返回 JSON 结构：
  { "task_id": string,       // 抽帧任务 ID
    "frame_count": number,   // 单帧图片数量
    "grid_count": number,    // 拼图数量
    "frames": [{              // 帧信息数组
      "file": string,         // 帧文件名
      "timestamp_sec": number,// 帧在视频中的时间戳（秒）
      "timestamp": string,    // 帧在视频中的时间戳（HH:MM:SS.mmm）
      "selection_reason": string, // 选取原因（first/global/action/settled）
      "object_key": string    // MinIO 对象键，可访问该帧图片
    }],
    "grids": [{               // 拼图信息数组
      "file": string,
      "object_key": string
    }],
    "frames_json_key": string // frames.json 的 MinIO 对象键
  }

错误处理：
  - 文件超过大小上限：提示需压缩后重新上传
  - 不支持的视频类型：明确列出支持的类型
  - 抽帧服务超时/不可达：可稍后重试一次
  - 产物上传失败：检查 MinIO 配置`,
      inputSchema: {
        type: 'object',
        properties: {
          object_key: {
            type: 'string',
            minLength: 4,
            maxLength: 1024,
            description: '待抽帧视频的对象存储键（任务说明中给出，形如 netdisk/xxx.mp4）',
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

  async extractFrames(
    objectKey: string,
    business: ArtifactBusinessRef = {},
  ): Promise<FrameExtractionOutput> {
    // 复用检查：携带业务标识且业务目录下已有完整抽帧产物时，直接组装返回，不打抽帧服务。
    // 命中标准（2026-11-05 定稿）：目录下存在至少一套 `{抽帧taskId}/frames.json` 且可解析；
    // 多套历史产物时取最新一套（lastModified 最大）。frames.json 是每套最后一笔写入，
    // 它存在则帧图几乎必然齐套。
    const resolved = this.resolveBusiness(business)
    if (resolved) {
      const reused = await this.tryReuseFrames(resolved)
      if (reused)
        return reused
    }

    const file = await this.fetchObject(objectKey)
    const taskId = await this.submitFrameTask(file)
    await this.pollTaskStatus(taskId)
    const zipBuffer = await this.downloadArtifactsZip(taskId)

    // 产物目录：携带业务标识时归档到业务目录（netdisk/video-frames/{scope}/{id}/{抽帧taskId}/...），
    // 否则回退纯工具域目录（netdisk/video-frames/{抽帧taskId}/...）。
    // 抽帧 taskId 层保留：重试产生新 taskId，避免新旧产物互相覆盖。模板见 artifact-paths.ts。
    const outputPrefix = frameOutputDir(this.resolveBusiness(business))

    return await this.processAndUploadArtifacts(taskId, zipBuffer, outputPrefix)
  }

  /**
   * 复用检查：列桶业务目录，找所有 `{抽帧taskId}/frames.json`，取 lastModified 最新一套，
   * 读 frames.json 元数据 + 列桶 frames/、grids/ 目录重建与首次调用同构的返回值。
   * 列桶/解析任一异常均视为未命中，回退正常抽帧流程（复用是优化不是硬依赖）。
   */
  private async tryReuseFrames(business: { scope: string, id: string }): Promise<FrameExtractionOutput | null> {
    const dir = frameReuseDir(business)
    try {
      // 找出目录下所有 frames.json（每套产物一个），取最新一套
      const allFramesJson: Array<{ key: string, lastModified: Date }> = []
      let token = ''
      do {
        const page = await this.minio.listPage(dir, { continuationToken: token, maxKeys: 1000 })
        for (const obj of page.objects) {
          if (obj.key.endsWith('/frames.json'))
            allFramesJson.push({ key: obj.key, lastModified: obj.lastModified })
        }
        token = page.nextToken ?? ''
      } while (token)
      if (allFramesJson.length === 0)
        return null
      const latest = allFramesJson.reduce((a, b) => (b.lastModified > a.lastModified ? b : a))
      const setDir = latest.key.slice(0, -'/frames.json'.length) // `{dir}/{抽帧taskId}`
      const taskId = setDir.split('/').pop() || 'reused'

      // 解析 frames.json 重建 frames（object_key 按固定目录规则重建）
      const framesJsonBuffer = await this.minio.getBuffer(latest.key)
      const framesData = JSON.parse(framesJsonBuffer.toString('utf8')) as { frames?: FrameEntry[] }
      if (!Array.isArray(framesData.frames) || framesData.frames.length === 0)
        return null
      const frames = framesData.frames.map(f => ({
        file: f.file,
        timestamp_sec: f.timestamp_sec,
        timestamp: f.timestamp,
        selection_reason: f.selection_reason,
        object_key: `${setDir}/frames/${f.file}`,
      }))

      // grids 列桶重建（frames.json 不含 grids 清单）
      const grids: FrameExtractionOutput['grids'] = []
      let gridToken = ''
      do {
        const gridPage = await this.minio.listPage(`${setDir}/grids/`, { continuationToken: gridToken, maxKeys: 1000 })
        for (const obj of gridPage.objects) {
          const fileName = obj.key.split('/').pop()
          if (fileName)
            grids.push({ file: fileName, object_key: obj.key })
        }
        gridToken = gridPage.nextToken ?? ''
      } while (gridToken)

      this.logger.log(`抽帧产物复用命中：${latest.key}（frames=${frames.length}, grids=${grids.length}），跳过抽帧服务调用`)
      return {
        task_id: taskId,
        frame_count: frames.length,
        grid_count: grids.length,
        frames,
        grids,
        frames_json_key: latest.key,
      }
    }
    catch (error) {
      this.logger.warn(`抽帧产物复用检查失败（${dir}）：${error instanceof Error ? error.message : String(error)}，回退重新抽帧`)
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
        `抽帧工具收到不完整的业务标识（scope=${JSON.stringify(business.business_scope) ?? 'undefined'}, id=${JSON.stringify(business.business_id) ?? 'undefined'}），回退纯工具域目录`,
      )
    }
    return null
  }

  /**
   * MinIO 代取：键前缀白名单 + 路径安全 + 大小上限（与 tool-ocr 对齐）。
   */
  private async fetchObject(objectKey: string): Promise<FetchedFile> {
    const { keyPrefix, maxFileBytes } = this.config.videoFrame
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
   * 提交抽帧任务：POST /api/frames/upload（multipart）。
   */
  private async submitFrameTask(file: FetchedFile): Promise<string> {
    if (!SUPPORTED_VIDEO_EXTS.has(file.extension)) {
      throw new Error(`不支持的视频类型 ${file.extension || '(无扩展名)'}。仅支持 ${[...SUPPORTED_VIDEO_EXTS].join('/')}。`)
    }

    const { baseUrl } = this.config.videoFrame
    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)]),
      encodeURIComponent(file.fileName),
    )

    let response: globalThis.Response
    try {
      response = await fetch(`${baseUrl}/api/frames/upload`, {
        method: 'POST',
        body: form,
      })
    }
    catch (error) {
      throw new Error(`视频抽帧服务不可达（${baseUrl}）：${error instanceof Error ? error.message : String(error)}`)
    }

    if (!response.ok) {
      throw new Error(`抽帧服务返回 HTTP ${response.status}，请检查文件是否损坏。`)
    }
    const result = await response.json() as UploadResponse
    this.logger.log(`抽帧任务已提交：${result.id}（${file.fileName}）`)
    return result.id
  }

  /**
   * 轮询任务状态直到 done/error/超时。
   */
  private async pollTaskStatus(taskId: string): Promise<void> {
    const { baseUrl, timeoutMs, pollIntervalMs } = this.config.videoFrame
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      let response: globalThis.Response
      try {
        response = await fetch(`${baseUrl}/api/frames/${taskId}`)
      }
      catch (error) {
        throw new Error(`轮询抽帧任务状态失败（${baseUrl}）：${error instanceof Error ? error.message : String(error)}`)
      }
      if (!response.ok) {
        throw new Error(`抽帧服务返回 HTTP ${response.status}`)
      }
      const status = await response.json() as StatusResponse

      if (status.status === 'done') {
        this.logger.log(`抽帧任务完成：${taskId}（frames=${status.frames?.frames ?? 0}, grids=${status.frames?.grids ?? 0}）`)
        return
      }
      if (status.status === 'error') {
        throw new Error(`抽帧任务失败：${status.error ?? '未知错误'}`)
      }

      await this.sleep(pollIntervalMs)
    }
    throw new Error(`抽帧任务超时（${Math.round(timeoutMs / 1000)}s），任务 ID：${taskId}`)
  }

  /**
   * 下载产物 zip 包：GET /api/frames/{id}/download。
   */
  private async downloadArtifactsZip(taskId: string): Promise<Buffer> {
    const { baseUrl } = this.config.videoFrame
    let response: globalThis.Response
    try {
      response = await fetch(`${baseUrl}/api/frames/${taskId}/download`)
    }
    catch (error) {
      throw new Error(`下载抽帧产物失败（${baseUrl}）：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!response.ok) {
      throw new Error(`下载产物返回 HTTP ${response.status}`)
    }
    const arrayBuffer = await response.arrayBuffer()
    return Buffer.from(arrayBuffer)
  }

  /**
   * 解压 zip 产物，上传图片到 MinIO，返回带 object_key 的结果。
   *
   * 安全措施：
   * - 限制最大条目数（防 zip bomb）
   * - 限制单文件解压大小
   * - 拒绝路径穿越（.., 绝对路径）
   * - 仅处理白名单文件类型（jpg, json, txt）
   */
  private async processAndUploadArtifacts(taskId: string, zipBuffer: Buffer, outputPrefix: string): Promise<FrameExtractionOutput> {
    const { maxZipEntries, maxZipEntrySize } = this.config.videoFrame
    const maxEntryBytes = maxZipEntrySize * 1024 * 1024

    // 解压 zip（使用 Node.js 内置 zlib，无需第三方依赖）
    let files: Map<string, Buffer>
    try {
      files = this.unzipToMemory(zipBuffer, maxZipEntries, maxEntryBytes)
    }
    catch (error) {
      throw new Error(`解压产物 zip 失败：${error instanceof Error ? error.message : String(error)}`)
    }

    // 解析 frames.json
    // 抽帧服务的产物 zip 顶层目录名带 `vf_<taskId>_<uuid>` 前缀，而非固定 `${taskId}/`，
    // 因此直接按文件名定位 frames.json，并以其所在目录作为产物根前缀（兼容根级或任意一层目录）。
    const framesJsonEntry = [...files.keys()].find(k => k.endsWith('frames.json'))
    if (!framesJsonEntry) {
      throw new Error('产物 zip 中缺少 frames.json')
    }
    const framesJsonBuffer = files.get(framesJsonEntry)
    const rootPrefix = framesJsonEntry.slice(0, -'frames.json'.length)

    let framesData: { frames: FrameEntry[] }
    try {
      framesData = JSON.parse(framesJsonBuffer.toString('utf8'))
    }
    catch {
      throw new Error('frames.json 解析失败')
    }

    // 上传 frames/*.jpg 和 grids/*.jpg 到 MinIO
    const frames: FrameExtractionOutput['frames'] = []
    const grids: FrameExtractionOutput['grids'] = []

    for (const [entryPath, buffer] of files) {
      // 标准化路径：去掉产物根前缀（rootPrefix），兼容 `vf_<taskId>_<uuid>/` 等任意一层目录
      const relPath = entryPath.startsWith(rootPrefix)
        ? entryPath.slice(rootPrefix.length)
        : entryPath

      // 仅处理白名单文件
      if (relPath.startsWith('frames/') && relPath.endsWith('.jpg')) {
        const fileName = relPath.split('/').pop()!
        const objectKey = `${outputPrefix}${taskId}/frames/${fileName}`
        await this.minio.put(objectKey, buffer, buffer.length, { contentType: 'image/jpeg' })

        // 查找该帧在 frames.json 中的元数据
        const frameEntry = framesData.frames.find(f => f.file === fileName)
        if (frameEntry) {
          frames.push({
            file: fileName,
            timestamp_sec: frameEntry.timestamp_sec,
            timestamp: frameEntry.timestamp,
            selection_reason: frameEntry.selection_reason,
            object_key: objectKey,
          })
        }
      }
      else if (relPath.startsWith('grids/') && relPath.endsWith('.jpg')) {
        const fileName = relPath.split('/').pop()!
        const objectKey = `${outputPrefix}${taskId}/grids/${fileName}`
        await this.minio.put(objectKey, buffer, buffer.length, { contentType: 'image/jpeg' })
        grids.push({ file: fileName, object_key: objectKey })
      }
    }

    // 上传 frames.json 到 MinIO
    const framesJsonObjectKey = `${outputPrefix}${taskId}/frames.json`
    await this.minio.put(framesJsonObjectKey, framesJsonBuffer, framesJsonBuffer.length, { contentType: 'application/json' })

    this.logger.log(`抽帧产物已上传到 MinIO：${outputPrefix}${taskId}/（frames=${frames.length}, grids=${grids.length}）`)

    return {
      task_id: taskId,
      frame_count: frames.length,
      grid_count: grids.length,
      frames,
      grids,
      frames_json_key: framesJsonObjectKey,
    }
  }

  /**
   * 使用 Node.js 内置 zlib 解压 zip 到内存。
   *
   * 安全限制：
   * - 限制最大条目数
   * - 限制单文件解压大小
   * - 拒绝路径穿越
   * - 仅允许白名单扩展名（.jpg, .json, .txt）
   */
  private unzipToMemory(zipBuffer: Buffer, maxEntries: number, maxEntrySize: number): Map<string, Buffer> {
    const result = new Map<string, Buffer>()

    // ZIP 格式：从尾部查找 Central Directory
    if (zipBuffer.length < 22) {
      throw new Error('zip 文件过小，格式无效')
    }

    // 查找 End of Central Directory Record (EOCD)
    let eocdOffset = -1
    const minEocdSize = 22
    const maxCommentLen = 65535
    const searchStart = Math.max(0, zipBuffer.length - minEocdSize - maxCommentLen)
    for (let i = zipBuffer.length - minEocdSize; i >= searchStart; i--) {
      if (zipBuffer.readUInt32LE(i) === 0x06054B50) {
        eocdOffset = i
        break
      }
    }
    if (eocdOffset === -1) {
      throw new Error('未找到 ZIP End of Central Directory Record')
    }

    const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10)
    const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16)

    if (totalEntries > maxEntries) {
      throw new Error(`zip 条目数 ${totalEntries} 超过上限 ${maxEntries}，疑似 zip bomb`)
    }

    // 解析 Central Directory 条目
    let offset = cdOffset
    for (let i = 0; i < totalEntries; i++) {
      if (offset + 46 > zipBuffer.length) {
        throw new Error('Central Directory 条目越界，zip 文件可能已损坏')
      }
      const signature = zipBuffer.readUInt32LE(offset)
      if (signature !== 0x02014B50) {
        throw new Error(`Central Directory 条目签名无效：0x${signature.toString(16)}`)
      }

      const compressionMethod = zipBuffer.readUInt16LE(offset + 10)
      const compressedSize = zipBuffer.readUInt32LE(offset + 20)
      const uncompressedSize = zipBuffer.readUInt32LE(offset + 24)
      const fileNameLength = zipBuffer.readUInt16LE(offset + 28)
      const extraFieldLength = zipBuffer.readUInt16LE(offset + 30)
      const fileCommentLength = zipBuffer.readUInt16LE(offset + 32)
      const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42)

      const fileName = zipBuffer.toString('utf8', offset + 46, offset + 46 + fileNameLength)

      // 移动到下一个 Central Directory 条目
      offset += 46 + fileNameLength + extraFieldLength + fileCommentLength

      // 跳过目录条目
      if (fileName.endsWith('/')) {
        continue
      }

      // 路径穿越防护
      if (fileName.includes('..') || fileName.startsWith('/') || fileName.includes('\\')) {
        throw new Error(`zip 条目路径非法（疑似路径穿越）：${fileName}`)
      }

      // 白名单扩展名
      const lowerName = fileName.toLowerCase()
      if (!lowerName.endsWith('.jpg') && !lowerName.endsWith('.json') && !lowerName.endsWith('.txt')) {
        continue
      }

      if (uncompressedSize > maxEntrySize) {
        throw new Error(`zip 条目 ${fileName} 解压后大小 ${(uncompressedSize / 1024 / 1024).toFixed(1)} MiB 超过上限 ${maxEntrySize / 1024 / 1024} MiB`)
      }

      // 读取 Local File Header 获取实际数据
      if (localHeaderOffset + 30 > zipBuffer.length) {
        throw new Error(`Local File Header 越界：${fileName}`)
      }
      const localSignature = zipBuffer.readUInt32LE(localHeaderOffset)
      if (localSignature !== 0x04034B50) {
        throw new Error(`Local File Header 签名无效：${fileName}`)
      }
      const localFileNameLength = zipBuffer.readUInt16LE(localHeaderOffset + 26)
      const localExtraFieldLength = zipBuffer.readUInt16LE(localHeaderOffset + 28)
      const dataOffset = localHeaderOffset + 30 + localFileNameLength + localExtraFieldLength
      const compressedData = zipBuffer.subarray(dataOffset, dataOffset + compressedSize)

      // 解压
      let fileBuffer: Buffer
      if (compressionMethod === 0) {
        // STORE（无压缩）
        fileBuffer = Buffer.from(compressedData)
      }
      else if (compressionMethod === 8) {
        // DEFLATE（raw deflate，无 zlib header）
        fileBuffer = inflateRawSync(compressedData)
      }
      else {
        throw new Error(`不支持的压缩方法 ${compressionMethod}（条目：${fileName}）`)
      }

      if (fileBuffer.length > maxEntrySize) {
        throw new Error(`zip 条目 ${fileName} 实际解压大小超过上限`)
      }

      result.set(fileName, fileBuffer)
    }

    return result
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}
