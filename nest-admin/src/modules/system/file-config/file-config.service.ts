import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { IMinioConfig, MinioConfig } from '~/config'
import { normalizePathPrefix } from '~/modules/netdisk/storage/file-url.builder'

import { UpdateFileConfigDto } from './file-config.dto'
import { FileConfigEntity } from './file-config.entity'

/** 内存缓存时长；update 会主动失效，多实例最多延迟该时长生效 */
const CACHE_TTL_MS = 30_000

export interface FileConfigView {
  id: number
  pathPrefix: string
  accessDomain: string | null
  accessPort: number | null
  storageRoot: string
  publicBaseUrl: string | null
  cdnBaseUrl: string | null
  updatedAt: Date | null
}

/**
 * 文件对外地址配置读写。
 *
 * - 单行表 + 唯一索引，首次访问时按 env 生成默认行；
 * - 值为空时回退 env，保证升级前依赖 MINIO_PUBLIC_DOMAIN 的部署不受影响；
 * - 读取走 30s 内存缓存，update 后立即刷新，其它实例最迟 30s 生效。
 */
@Injectable()
export class FileConfigService implements OnModuleInit {
  private readonly logger = new Logger(FileConfigService.name)
  private cache: FileConfigView
  private loadedAt = 0
  private loading: Promise<FileConfigView> | null = null

  constructor(
    @InjectRepository(FileConfigEntity)
    private readonly repo: Repository<FileConfigEntity>,
    @Inject(MinioConfig.KEY)
    private readonly minioConfig: IMinioConfig,
  ) {
    this.cache = this.buildDefaults()
  }

  async onModuleInit() {
    await this.get().catch((error: Error) => {
      this.logger.warn(`文件配置加载失败，暂用环境变量默认值: ${error.message}`)
    })
  }

  /** 同步读取最后一次加载结果，供同步 getter 使用 */
  getSync(): FileConfigView {
    return this.cache
  }

  async get(): Promise<FileConfigView> {
    if (Date.now() - this.loadedAt < CACHE_TTL_MS)
      return this.cache

    if (!this.loading) {
      this.loading = this.loadFromDb()
        .catch((error: Error) => {
          this.logger.warn(`文件配置读取失败，暂用环境变量默认值: ${error.message}`)
          // 失败后短暂退避，避免数据库抖动时每次请求都打库
          this.loadedAt = Date.now() - CACHE_TTL_MS + 5_000
          return this.cache
        })
        .finally(() => {
          this.loading = null
        })
    }

    return this.loading
  }

  async update(dto: UpdateFileConfigDto): Promise<FileConfigView> {
    const current = await this.get()
    // 只覆盖显式传入的字段，避免 undefined 冲掉已保存配置
    const patch = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as UpdateFileConfigDto
    const next = this.normalize({ ...current, ...patch })
    const payload = this.toEntityPayload(next)

    const row = await this.repo.findOne({ where: { singleton: 1 } })
    if (row)
      await this.repo.update(row.id, payload)
    else
      await this.repo.insert({ ...payload, singleton: 1 })

    this.cache = {
      ...next,
      id: row?.id ?? this.cache.id,
      updatedAt: new Date(),
    }
    this.loadedAt = Date.now()
    return this.cache
  }

  private async loadFromDb(): Promise<FileConfigView> {
    let row = await this.repo.findOne({ where: { singleton: 1 } })

    if (!row) {
      try {
        await this.repo.insert(this.defaultRow())
      }
      catch {
        // 多实例并发首次启动时可能唯一键冲突，重新读取即可
      }
      row = await this.repo.findOne({ where: { singleton: 1 } })
    }

    if (!row)
      throw new Error('file_config 初始化失败')

    this.cache = this.resolve(row)
    this.loadedAt = Date.now()
    return this.cache
  }

  private buildDefaults(): FileConfigView {
    return {
      id: 0,
      pathPrefix: '/files',
      accessDomain: null,
      accessPort: null,
      storageRoot: this.minioConfig.bucket,
      publicBaseUrl: this.minioConfig.publicDomain?.trim() || null,
      cdnBaseUrl: null,
      updatedAt: null,
    }
  }

  private defaultRow(): Partial<FileConfigEntity> {
    const defaults = this.buildDefaults()
    return {
      singleton: 1,
      pathPrefix: defaults.pathPrefix,
      storageRoot: defaults.storageRoot,
      publicBaseUrl: defaults.publicBaseUrl,
    }
  }

  private resolve(row: FileConfigEntity): FileConfigView {
    const defaults = this.buildDefaults()
    return {
      id: row.id,
      pathPrefix: row.pathPrefix?.trim() || defaults.pathPrefix,
      accessDomain: row.accessDomain?.trim() || null,
      accessPort: row.accessPort ?? null,
      storageRoot: row.storageRoot?.trim() || defaults.storageRoot,
      // 未配置时回退 env，兼容升级前依赖 MINIO_PUBLIC_DOMAIN 的部署
      publicBaseUrl: row.publicBaseUrl?.trim() || defaults.publicBaseUrl,
      cdnBaseUrl: row.cdnBaseUrl?.trim() || null,
      updatedAt: row.updatedAt ?? null,
    }
  }

  private normalize(config: FileConfigView): FileConfigView {
    const storageRoot = (config.storageRoot ?? '').trim().replace(/^\/+|\/+$/g, '')
      || this.minioConfig.bucket
    // 签名 path 使用真实桶名，存储根不一致会导致对外路径与签名路径不匹配
    if (storageRoot !== this.minioConfig.bucket)
      throw new BadRequestException(`存储根路径必须与对象存储桶名一致（${this.minioConfig.bucket}）`)

    return {
      ...config,
      pathPrefix: normalizePathPrefix(config.pathPrefix) || '/files',
      storageRoot,
      accessDomain: this.normalizeAccessDomain(config.accessDomain),
      accessPort: config.accessPort ?? null,
      publicBaseUrl: this.normalizeBaseUrl(config.publicBaseUrl, '对外访问基础 URL'),
      cdnBaseUrl: this.normalizeBaseUrl(config.cdnBaseUrl, 'CDN 加速地址'),
    }
  }

  private normalizeAccessDomain(value?: string | null): string | null {
    const raw = (value ?? '').trim().replace(/\/+$/, '')
    if (!raw)
      return null

    const candidate = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
    try {
      const url = new URL(candidate)
      if (url.pathname !== '/' && url.pathname !== '')
        throw new Error('path')
    }
    catch {
      throw new BadRequestException('访问域名只能是 host[:port]，路径请配置 path 前缀')
    }
    return raw
  }

  private normalizeBaseUrl(value: string | null | undefined, label: string): string | null {
    const raw = (value ?? '').trim().replace(/\/+$/, '')
    if (!raw)
      return null

    let url: URL
    try {
      url = new URL(raw)
    }
    catch {
      throw new BadRequestException(`${label}必须是合法 URL`)
    }

    if (!/^https?:$/.test(url.protocol))
      throw new BadRequestException(`${label}只支持 http/https`)
    if (url.search || url.hash)
      throw new BadRequestException(`${label}不能包含查询参数或锚点`)

    return raw
  }

  private toEntityPayload(config: FileConfigView): Partial<FileConfigEntity> {
    return {
      pathPrefix: config.pathPrefix,
      accessDomain: config.accessDomain,
      accessPort: config.accessPort,
      storageRoot: config.storageRoot,
      publicBaseUrl: config.publicBaseUrl,
      cdnBaseUrl: config.cdnBaseUrl,
    }
  }
}
