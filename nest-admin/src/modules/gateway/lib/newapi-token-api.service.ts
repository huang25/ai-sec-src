import type { NewapiUserCredential } from './newapi-client.service'

import { Injectable } from '@nestjs/common'
import { BusinessException } from '~/common/exceptions/biz.exception'

import { ErrorEnum } from '~/constants/error-code.constant'
import { NewapiEndpoint, NewapiTokenStatus } from '../gateway.constant'
import { NewapiClientService } from './newapi-client.service'

/** new-api tokens 行（管理 API 视角；key 为掩码形态） */
export interface NewapiTokenRow {
  id: number
  user_id: number
  /** 掩码形态 zIxf***...OXVq（明文仅 fetchKey 一次性获取） */
  key: string
  status: number
  name: string
  created_time: number
  accessed_time: number
  expired_time: number
  remain_quota: number
  unlimited_quota: boolean
  model_limits_enabled: boolean
  model_limits: string
  allow_ips: string
  used_quota: number
  group: string
  allow_user_quota_query?: boolean
}

export interface NewapiTokenCreateInput {
  name: string
  remainQuota?: number
  unlimitedQuota?: boolean
  /** unix 秒；-1 永不过期 */
  expiredTime?: number
  modelLimitsEnabled?: boolean
  /** 逗号分隔模型白名单（对外模型名） */
  modelLimits?: string
  allowIps?: string
  group?: string
  allowUserQuotaQuery?: boolean
}

export interface NewapiTokenUpdateInput {
  id: number
  name?: string
  status?: number
  expiredTime?: number
  remainQuota?: number
  unlimitedQuota?: boolean
  modelLimitsEnabled?: boolean
  modelLimits?: string
  allowIps?: string
  group?: string
}

/**
 * new-api token 管理（纯管理 API 实现）
 *
 * new-api /api/token/* 仅"本人"身份可用 → 一律以归属模型账户代登录（GwCredentialService
 * 提供确定性口令）调用；明文 key 经 POST /api/token/{id}/key 一次性取回（无库直写、
 * 无缓存协同，缓存失效由 new-api 自身处理）。
 */
@Injectable()
export class NewapiTokenApiService {
  constructor(
    private readonly client: NewapiClientService,
  ) {}

  /** 建议搭配：创建后立即 fetchKey 一次性回显（明文不留存） */
  async create(cred: NewapiUserCredential, input: NewapiTokenCreateInput): Promise<{ id: number }> {
    const data = await this.client.postAs<any>(cred, NewapiEndpoint.tokenCreate, {
      name: input.name,
      remain_quota: input.remainQuota ?? 0,
      unlimited_quota: input.unlimitedQuota ?? true,
      expired_time: input.expiredTime ?? -1,
      model_limits_enabled: input.modelLimitsEnabled ?? false,
      model_limits: input.modelLimits ?? '',
      allow_ips: input.allowIps ?? '',
      group: input.group ?? 'default',
      ...(input.allowUserQuotaQuery === undefined ? {} : { allow_user_quota_query: input.allowUserQuotaQuery }),
    })
    if (Number.isSafeInteger(Number(data)) && Number(data) > 0)
      return { id: Number(data) }
    if (data && typeof data === 'object' && Number.isSafeInteger(Number(data.id)) && Number(data.id) > 0)
      return { id: Number((data as any).id) }
    // 某些版本创建不返回 id：退化为按名称查询最新
    return this.findByLatestName(cred, input.name)
  }

  /** 按名称查询本人最新 token（创建响应缺 id 时的兜底） */
  private async findByLatestName(cred: NewapiUserCredential, name: string): Promise<{ id: number }> {
    const hit = await this.findByName(cred, name)
    if (!hit)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
    return { id: hit.id }
  }

  /** 一次性取回明文 key（无 sk- 前缀） */
  async fetchKey(cred: NewapiUserCredential, tokenId: number): Promise<string> {
    const data = await this.client.postAs<any>(cred, NewapiEndpoint.tokenKey(tokenId), {})
    const key = data?.key
    if (!key)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
    return key
  }

  /** 本名下 token 列表 */
  async list(cred: NewapiUserCredential, page = 1, pageSize = 100): Promise<NewapiTokenRow[]> {
    const data = await this.client.getAs<any>(cred, NewapiEndpoint.tokenList, {
      p: page,
      page_size: pageSize,
    })
    return (data?.items ?? data ?? []) as NewapiTokenRow[]
  }

  async get(cred: NewapiUserCredential, tokenId: number): Promise<NewapiTokenRow | undefined> {
    for (let page = 1; page <= 100; page++) {
      const rows = await this.list(cred, page, 100)
      const hit = rows.find(t => t.id === tokenId)
      if (hit || rows.length < 100)
        return hit
    }
    throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
  }

  async findByName(cred: NewapiUserCredential, name: string): Promise<NewapiTokenRow | undefined> {
    let match: NewapiTokenRow | undefined
    for (let page = 1; page <= 100; page++) {
      const rows = await this.list(cred, page, 100)
      for (const row of rows) {
        if (row.name !== name)
          continue
        if (match)
          throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
        match = row
      }
      if (rows.length < 100)
        return match
    }
    throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
  }

  async update(cred: NewapiUserCredential, input: NewapiTokenUpdateInput): Promise<void> {
    // new-api PUT 为全量更新：先读原行，合并变更字段
    const origin = await this.get(cred, input.id)
    if (!origin)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
    await this.client.putAs(cred, NewapiEndpoint.tokenUpdate, {
      ...origin,
      id: input.id,
      ...(input.name !== undefined ? { name: input.name } : null),
      ...(input.status !== undefined ? { status: input.status } : null),
      ...(input.expiredTime !== undefined ? { expired_time: input.expiredTime } : null),
      ...(input.remainQuota !== undefined ? { remain_quota: input.remainQuota } : null),
      ...(input.unlimitedQuota !== undefined ? { unlimited_quota: input.unlimitedQuota } : null),
      ...(input.modelLimitsEnabled !== undefined ? { model_limits_enabled: input.modelLimitsEnabled } : null),
      ...(input.modelLimits !== undefined ? { model_limits: input.modelLimits } : null),
      ...(input.allowIps !== undefined ? { allow_ips: input.allowIps } : null),
      ...(input.group !== undefined ? { group: input.group } : null),
    })
  }

  async setStatus(cred: NewapiUserCredential, tokenId: number, enabled: boolean): Promise<void> {
    await this.client.putAs(cred, NewapiEndpoint.tokenUpdate, {
      id: tokenId,
      status: enabled ? NewapiTokenStatus.ENABLED : NewapiTokenStatus.DISABLED,
    }, { status_only: true })
  }

  async remove(cred: NewapiUserCredential, tokenId: number): Promise<void> {
    await this.client.deleteAs(cred, NewapiEndpoint.tokenDelete(tokenId))
  }
}
