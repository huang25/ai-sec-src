import type { ConfigKeyPaths } from '~/config'

import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { MinioService } from '~/modules/netdisk/storage/minio.service'

import {
  CreateEnterpriseConfigSchemeDto,
  EnterpriseConfigSchemeVo,
  UpdateEnterpriseConfigSchemeDto,
} from './enterprise-config-scheme.dto'
import { EnterpriseConfigSchemeEntity } from './enterprise-config-scheme.entity'
import { EnterpriseConfigDto } from './enterprise-config.dto'

export type EnterpriseConfig = Required<EnterpriseConfigDto>

const DEFAULTS: EnterpriseConfig = {
  platformLogoFull: '',
  logoSingle: '',
  name: '',
  slogan: '',
  loginBackground: '',
}

/** 品牌资源字段：这三项目前存 MinIO objectKey，对外读取时签发 URL */
const ASSET_FIELDS = ['platformLogoFull', 'logoSingle', 'loginBackground'] as const
/** 品牌图 objectKey 前缀，用于区分「需签发的 key」与「存量 /upload/ 相对路径」 */
const BRAND_KEY_PREFIX = 'brand/'

/** 把 DTO 中的字段规整为完整配置，缺失字段用空串兜底 */
function normalizeConfig(config?: EnterpriseConfigDto): EnterpriseConfig {
  return {
    platformLogoFull: config?.platformLogoFull ?? '',
    logoSingle: config?.logoSingle ?? '',
    name: config?.name ?? '',
    slogan: config?.slogan ?? '',
    loginBackground: config?.loginBackground ?? '',
  }
}

/** 解析数据库 JSON，非法内容回落空配置，避免脏数据导致接口 500 */
function parseConfig(configJson: string): EnterpriseConfig {
  try {
    return normalizeConfig(JSON.parse(configJson))
  }
  catch {
    return { ...DEFAULTS }
  }
}

/** 从完整签名 URL 还原 objectKey；非 http URL（objectKey / 存量 /upload/ 路径）原样返回 */
function toStoredValue(value: string, bucket: string): string {
  if (!/^https?:\/\//i.test(value))
    return value
  try {
    const { pathname } = new URL(value)
    // 签名 path 形如 /{bucket}/{key}，pathPrefix 可能插入 bucket 之前
    const marker = `/${bucket}/`
    const index = pathname.indexOf(marker)
    if (index >= 0)
      return pathname.slice(index + marker.length)
  }
  catch {
    // 非法 URL 原样保留，由后续访问时自行失败，不污染配置
  }
  return value
}

@Injectable()
export class EnterpriseConfigService {
  constructor(
    @InjectRepository(EnterpriseConfigSchemeEntity)
    private schemeRepository: Repository<EnterpriseConfigSchemeEntity>,
    private minio: MinioService,
    private configService: ConfigService<ConfigKeyPaths>,
  ) {}

  /** 读取当前激活方案的配置，品牌资源字段签发为可访问的完整 URL */
  async getConfig(): Promise<EnterpriseConfig> {
    const active = await this.schemeRepository.findOne({ where: { isActive: true } })
    const config = active ? parseConfig(active.configJson) : { ...DEFAULTS }
    return this.signAssetUrls(config)
  }

  async listSchemes(): Promise<EnterpriseConfigSchemeVo[]> {
    const rows = await this.schemeRepository.find({ order: { id: 'ASC' } })
    return Promise.all(rows.map(row => this.toVo(row)))
  }

  async createScheme(dto: CreateEnterpriseConfigSchemeDto): Promise<EnterpriseConfigSchemeVo> {
    const stored = this.normalizeForStorage(dto.config)
    const row = await this.schemeRepository.save(
      this.schemeRepository.create({
        name: dto.name,
        configJson: JSON.stringify(stored),
        isActive: false,
      }),
    )
    return this.toVo(row)
  }

  async updateScheme(id: number, dto: UpdateEnterpriseConfigSchemeDto): Promise<EnterpriseConfigSchemeVo> {
    const row = await this.findScheme(id)
    this.assertNotBuiltin(row)
    if (dto.name !== undefined)
      row.name = dto.name
    if (dto.config !== undefined)
      row.configJson = JSON.stringify(this.normalizeForStorage(dto.config))
    await this.schemeRepository.save(row)
    return this.toVo(row)
  }

  async deleteScheme(id: number): Promise<void> {
    const row = await this.findScheme(id)
    this.assertNotBuiltin(row)
    await this.schemeRepository.delete(id)
    // 删除激活方案后自动激活剩余最早的一套，避免无生效方案
    if (row.isActive) {
      const fallback = await this.schemeRepository.findOne({ order: { id: 'ASC' } })
      if (fallback) {
        fallback.isActive = true
        await this.schemeRepository.save(fallback)
      }
    }
  }

  /** 应用方案：先把全部方案置为非激活，再把目标方案激活 */
  async applyScheme(id: number): Promise<void> {
    await this.findScheme(id)
    await this.schemeRepository.manager.transaction(async (manager) => {
      const repo = manager.getRepository(EnterpriseConfigSchemeEntity)
      await repo.update({ isActive: true }, { isActive: false })
      await repo.update(id, { isActive: true })
    })
  }

  private async findScheme(id: number): Promise<EnterpriseConfigSchemeEntity> {
    const row = await this.schemeRepository.findOne({ where: { id } })
    if (!row)
      throw new NotFoundException(`企业配置方案 ${id} 不存在`)
    return row
  }

  private assertNotBuiltin(row: EnterpriseConfigSchemeEntity) {
    if (row.isBuiltin)
      throw new ForbiddenException('内置默认方案不可编辑或删除')
  }

  /** 保存前归一化：完整签名 URL 还原为 objectKey，避免过期签名污染配置 */
  private normalizeForStorage(config?: EnterpriseConfigDto): EnterpriseConfig {
    const normalized = normalizeConfig(config)
    const bucket = this.configService.get('minio.bucket', 'ai-sec')
    for (const field of ASSET_FIELDS)
      normalized[field] = toStoredValue(normalized[field], bucket)
    return normalized
  }

  /** 品牌图 objectKey 签发为对外 URL；签发失败保留原值，不阻塞页面渲染 */
  private async signAssetUrls(config: EnterpriseConfig): Promise<EnterpriseConfig> {
    const result = { ...config }
    await Promise.all(ASSET_FIELDS.map(async (field) => {
      const value = result[field]
      if (!value.startsWith(BRAND_KEY_PREFIX))
        return
      try {
        result[field] = await this.minio.getDownloadUrl(value)
      }
      catch {
        // 对象存储抖动时保留 objectKey，页面会回退到默认图
      }
    }))
    return result
  }

  private async toVo(row: EnterpriseConfigSchemeEntity): Promise<EnterpriseConfigSchemeVo> {
    return {
      id: row.id,
      name: row.name,
      isActive: row.isActive,
      isBuiltin: row.isBuiltin ?? false,
      config: await this.signAssetUrls(parseConfig(row.configJson)),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }
}
