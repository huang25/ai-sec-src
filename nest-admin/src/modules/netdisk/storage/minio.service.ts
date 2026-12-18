import type { BucketItemStat } from 'minio'
import type { Readable } from 'node:stream'

import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { Client, CopyDestinationOptions, CopySourceOptions } from 'minio'

import { IMinioConfig, MinioConfig } from '~/config'
import { FileConfigService } from '~/modules/system/file-config/file-config.service'

import { buildAttachmentDisposition, normalizePathPrefix } from './file-url.builder'

export interface MinioObjectItem {
  key: string
  size: number
  etag: string
  lastModified: Date
}

export interface MinioListPage {
  objects: MinioObjectItem[]
  prefixes: string[]
  nextToken: string | null
}

export interface MinioPutOptions {
  /** 自定义元数据，写入 x-amz-meta 前缀的 header */
  userMetadata?: Record<string, string>
  contentType?: string
  ifNoneMatch?: '*'
}

const REMOVE_BATCH_SIZE = 1000
/** S3 自定义元数据的值只能是 ASCII，非 ASCII 内容用该前缀标记为 base64 */
const META_ENCODE_PREFIX = 'b64:'

/** 对外访问基址：origin + path 前缀（不含 bucket，签名 path 自带 bucket） */
interface ExternalAccess {
  origin: string
  pathPrefix: string
}

export function encodeMetaValue(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value))
    return value
  return `${META_ENCODE_PREFIX}${Buffer.from(value, 'utf8').toString('base64')}`
}

export function decodeMetaValue(value?: string | null): string {
  if (!value)
    return ''
  if (!value.startsWith(META_ENCODE_PREFIX))
    return value
  return Buffer.from(value.slice(META_ENCODE_PREFIX.length), 'base64').toString('utf8')
}

/**
 * MinIO(S3) 基础设施层封装：只负责对象读写，不感知业务路径语义
 */
@Injectable()
export class MinioService implements OnModuleInit {
  private readonly logger = new Logger(MinioService.name)
  private readonly client: Client
  private readonly bucket: string
  /** 外部域名的签名 client，仅在对外访问配置变化时重建 */
  private signerCache: { origin: string, client: Client } | null = null

  constructor(
    @Inject(MinioConfig.KEY) private readonly config: IMinioConfig,
    private readonly fileConfig: FileConfigService,
  ) {
    this.bucket = config.bucket
    this.client = new Client({
      endPoint: config.endPoint,
      port: config.port,
      useSSL: config.useSSL,
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      region: config.region,
      pathStyle: true,
      partSize: config.partSize,
    })
  }

  /** 下载地址有效期（秒）：统一签发预签名地址，不再有永久直链 */
  get downloadUrlTtlSeconds(): number | null {
    return this.config.presignExpire
  }

  get maxFileSize(): number {
    return this.config.maxFileSize
  }

  async onModuleInit() {
    try {
      if (!(await this.client.bucketExists(this.bucket))) {
        await this.client.makeBucket(this.bucket, this.config.region)
        this.logger.log(`已创建对象存储桶: ${this.bucket}`)
      }
      this.logger.log(
        `对象存储已就绪: ${this.config.useSSL ? 'https' : 'http'}://${this.config.endPoint}:${this.config.port}/${this.bucket}`,
      )
    }
    catch (error) {
      // 不阻塞应用启动，具体操作时再抛错，避免对象存储抖动导致整个服务不可用
      this.logger.error(
        `对象存储初始化失败(${this.config.endPoint}:${this.config.port}/${this.bucket}): ${(error as Error).message}`,
      )
    }
  }

  /** 上传对象，body 支持流或 Buffer */
  async put(key: string, body: Readable | Buffer | string, size?: number, options: MinioPutOptions = {}) {
    const metadata = this.encodeMetadata(options.userMetadata)
    if (options.contentType)
      metadata['Content-Type'] = options.contentType
    if (options.ifNoneMatch)
      metadata['If-None-Match'] = options.ifNoneMatch

    return this.client.putObject(this.bucket, key, body, size, metadata)
  }

  /** 获取对象元信息，不存在时返回 null */
  async tryStat(key: string): Promise<BucketItemStat | null> {
    try {
      return await this.client.statObject(this.bucket, key)
    }
    catch (error) {
      if (this.isNotFound(error))
        return null
      throw error
    }
  }

  async getObject(key: string): Promise<Readable> {
    return this.client.getObject(this.bucket, key)
  }

  /**
   * 按字节范围读取对象片段（S3 Range GET）。
   * 只用于元数据探测（如视频容器头解析），避免为读几十 KB 头部而拉全量大文件。
   */
  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    const length = end - start + 1
    if (length <= 0)
      return Buffer.alloc(0)
    const stream = await this.client.getPartialObject(this.bucket, key, start, length)
    const chunks: Buffer[] = []
    for await (const chunk of stream)
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
    return Buffer.concat(chunks)
  }

  /** 读成 Buffer。只用于小对象（技能包文件等），大文件请用 getObject 流式处理。 */
  async getBuffer(key: string): Promise<Buffer> {
    const stream = await this.client.getObject(this.bucket, key)
    const chunks: Buffer[] = []
    for await (const chunk of stream)
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
    return Buffer.concat(chunks)
  }

  /** 判断文件或目录(以 / 结尾的占位对象)是否存在 */
  async exists(key: string): Promise<boolean> {
    return (await this.tryStat(key)) !== null
  }

  /** 分页列举，delimiter 传 '/' 时 prefix 模拟目录 */
  async listPage(
    prefix: string,
    options: { continuationToken?: string, delimiter?: string, maxKeys?: number } = {},
  ): Promise<MinioListPage> {
    const res = await this.client.listObjectsV2Query(
      this.bucket,
      prefix,
      options.continuationToken ?? '',
      options.delimiter ?? '',
      options.maxKeys ?? 100,
      '',
    )

    const objects: MinioObjectItem[] = []
    const prefixes: string[] = []
    for (const item of res.objects) {
      if (item.prefix) {
        prefixes.push(item.prefix)
      }
      else if (item.name) {
        objects.push({
          key: item.name,
          size: item.size ?? 0,
          etag: item.etag ?? '',
          lastModified: item.lastModified ? new Date(item.lastModified) : new Date(),
        })
      }
    }

    return {
      objects,
      prefixes,
      nextToken: res.isTruncated ? res.nextContinuationToken : null,
    }
  }

  /** 列举某前缀下全部对象（用于目录级移动/复制/删除），注意按页拉取避免超出 S3 单次 1000 条限制 */
  async listAll(prefix: string): Promise<MinioObjectItem[]> {
    const result: MinioObjectItem[] = []
    let token = ''
    do {
      const page = await this.listPage(prefix, { continuationToken: token, maxKeys: 1000 })
      result.push(...page.objects)
      token = page.nextToken ?? ''
    } while (token)

    return result
  }

  /** 统计某个前缀下的对象数量与总大小 */
  async aggregate(prefix: string): Promise<{ count: number, size: number }> {
    let count = 0
    let size = 0
    let token = ''
    do {
      const page = await this.listPage(prefix, { continuationToken: token, maxKeys: 1000 })
      for (const item of page.objects) {
        count++
        size += item.size
      }
      token = page.nextToken ?? ''
    } while (token)

    return { count, size }
  }

  async remove(key: string): Promise<void> {
    await this.client.removeObject(this.bucket, key)
  }

  /** 清理中断上传残留的分片 */
  async removeIncompleteUpload(key: string): Promise<void> {
    await this.client.removeIncompleteUpload(this.bucket, key)
  }

  /** 批量删除，S3 单次最多 1000 个 */
  async removeMany(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += REMOVE_BATCH_SIZE) {
      const batch = keys.slice(i, i + REMOVE_BATCH_SIZE)
      if (batch.length > 0)
        await this.client.removeObjects(this.bucket, batch)
    }
  }

  /**
   * 复制对象；传 userMetadata 时以 REPLACE 方式覆盖元数据（用于修改文件备注）
   */
  async copy(
    srcKey: string,
    destKey: string,
    options: { userMetadata?: Record<string, string>, contentType?: string, replaceMetadata?: boolean } = {},
  ): Promise<void> {
    const replace = options.replaceMetadata ?? !!options.userMetadata
    const source = new CopySourceOptions({
      Bucket: this.bucket,
      Object: srcKey,
    })
    const dest = new CopyDestinationOptions({
      Bucket: this.bucket,
      Object: destKey,
      MetadataDirective: replace ? 'REPLACE' : 'COPY',
      UserMetadata: this.encodeMetadata(options.userMetadata),
      ...(options.contentType ? { Headers: { 'Content-Type': options.contentType } } : {}),
    })

    await this.client.copyObject(source, dest)
  }

  /** S3 没有 rename，等价于 copy + remove */
  async move(srcKey: string, destKey: string): Promise<void> {
    if (srcKey === destKey)
      return
    const stat = await this.tryStat(srcKey)
    await this.copy(srcKey, destKey, {
      replaceMetadata: false,
      contentType: this.getContentType(stat),
    })
    await this.remove(srcKey)
  }

  /**
   * 获取对象访问地址：一律签发短时预签名 URL，不再返回公网永久直链。
   *
   * 配置了对外访问域名时，用该域名做离线签名，再把 nginx 的 path 前缀插回 URL，
   * 因此浏览器访问的仍然是统一入口，但必须持有有效签名才能取到对象。
   *
   * @param key 对象存储键
   * @param options 下载选项
   * @param options.filename 下载时使用的附件文件名
   * @param options.inline PDF 预览时签入内联指令和 application/pdf，兼容旧对象的通用 MIME 类型
   */
  async getDownloadUrl(
    key: string,
    options: { filename?: string, inline?: boolean } = {},
  ): Promise<string> {
    const config = await this.fileConfig.get().catch(() => this.fileConfig.getSync())
    let responseHeaders: Record<string, string> | undefined
    if (options.inline && /\.pdf$/i.test(key)) {
      responseHeaders = {
        'response-content-disposition': 'inline',
        'response-content-type': 'application/pdf',
      }
    }
    else if (options.filename) {
      responseHeaders = { 'response-content-disposition': buildAttachmentDisposition(options.filename) }
    }
    const external = this.resolveExternalAccess(config)
    const signer = external ? this.getSigner(external) : this.client

    const signedUrl = await signer.presignedGetObject(
      this.bucket,
      key,
      this.config.presignExpire,
      responseHeaders,
    )

    if (!external?.pathPrefix)
      return signedUrl

    // 签名 path 为 /{bucket}/{key}，外部访问还需拼回 nginx 的 path 前缀
    const parsed = new URL(signedUrl)
    return `${parsed.origin}${external.pathPrefix}${parsed.pathname}${parsed.search}`
  }

  /** 从文件配置解析对外访问基址；未配置域名时返回 null，继续用内网 endpoint 预签名 */
  private resolveExternalAccess(config: {
    accessDomain: string | null
    accessPort: number | null
    pathPrefix: string
    publicBaseUrl: string | null
  }): ExternalAccess | null {
    const bucketPath = `/${this.bucket}`
    const publicBaseUrl = (config.publicBaseUrl ?? '').trim().replace(/\/+$/, '')
    if (publicBaseUrl) {
      try {
        const url = new URL(publicBaseUrl)
        let pathPrefix = url.pathname.replace(/\/+$/, '')
        // 兼容旧语义：publicBaseUrl 曾包含 bucket，签名 path 已自带，需去掉避免重复
        if (pathPrefix.endsWith(bucketPath))
          pathPrefix = pathPrefix.slice(0, -bucketPath.length)
        return { origin: url.origin, pathPrefix }
      }
      catch {
        // 非法 URL 已由配置保存时拦截，这里兜底走域名拼接
      }
    }

    const domain = (config.accessDomain ?? '').trim().replace(/\/+$/, '')
    if (!domain)
      return null

    try {
      const hasScheme = /^https?:\/\//i.test(domain)
      const url = new URL(hasScheme ? domain : `http://${domain}`)
      if (!hasScheme && config.accessPort && !url.port) {
        url.port = String(config.accessPort)
        if (config.accessPort === 443)
          url.protocol = 'https:'
      }
      return {
        origin: url.origin,
        pathPrefix: normalizePathPrefix(config.pathPrefix),
      }
    }
    catch {
      return null
    }
  }

  /** 外部域名的签名 client：预签名是离线计算，只影响 URL 里的 host 与端口 */
  private getSigner(access: ExternalAccess): Client {
    if (this.signerCache?.origin === access.origin)
      return this.signerCache.client

    const url = new URL(access.origin)
    const client = new Client({
      endPoint: url.hostname,
      port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
      useSSL: url.protocol === 'https:',
      accessKey: this.config.accessKey,
      secretKey: this.config.secretKey,
      region: this.config.region,
      pathStyle: true,
    })
    this.signerCache = { origin: access.origin, client }
    return client
  }

  /** 元数据值统一转成 S3 可接受的 ASCII */
  private encodeMetadata(userMetadata?: Record<string, string>): Record<string, string> {
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(userMetadata ?? {})) {
      if (value !== undefined && value !== null)
        result[key] = encodeMetaValue(String(value))
    }
    return result
  }

  private getContentType(stat: BucketItemStat | null): string | undefined {
    const meta = stat?.metaData ?? {}
    return meta['content-type'] ?? meta['Content-Type']
  }

  private isNotFound(error: unknown): boolean {
    const err = error as { code?: string, statusCode?: number }
    return err?.code === 'NotFound'
      || err?.code === 'NoSuchKey'
      || err?.code === 'NoSuchObject'
      || err?.statusCode === 404
  }
}
