import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'

import axios from 'axios'
import { isEmpty, omit } from 'lodash'
import { Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'

import { GatewayAuditService } from '../audit/gateway-audit.service'
import { GwModelEntity } from '../entities/gw-model.entity'
import { GwTestRecordEntity } from '../entities/gw-test-record.entity'
import { NewapiEndpoint } from '../gateway.constant'
import { NewapiClientService } from '../lib/newapi-client.service'
import { ModelService } from '../model/model.service'
import { allGatewayChannels, channelPublication } from './channel-models'
import { ChannelCreateDto, ChannelUpdateDto, ProbeModelsDto } from './channel.dto'

/** new-api 渠道状态：1 启用 / 2 手动禁用 / 3 自动禁用 */
export const CHANNEL_STATUS = {
  ENABLED: 1,
  DISABLED_MANUAL: 2,
  DISABLED_AUTO: 3,
} as const

function safeChannelUrl(value: unknown): string {
  const raw = String(value ?? '')
  try {
    const url = new URL(raw)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  }
  catch {
    return raw.split('?')[0].slice(0, 500)
  }
}

function channelAuditData(channel: any, credentialChanged = false, remarkChanged = false) {
  return {
    name: channel?.name ?? '',
    type: channel?.type ?? null,
    baseUrl: safeChannelUrl(channel?.base_url),
    models: String(channel?.models ?? '').split(',').map((name: string) => name.trim()).filter(Boolean),
    modelMapping: auditModelMapping(channel?.model_mapping),
    group: channel?.group ?? '',
    status: channel?.status ?? null,
    priority: channel?.priority ?? null,
    weight: channel?.weight ?? null,
    testModel: channel?.test_model ?? '',
    hasRemark: Boolean(channel?.remark),
    credentialChanged,
    remarkChanged,
  }
}

function auditModelMapping(raw: unknown): Record<string, string> {
  if (!raw)
    return {}
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    return value && typeof value === 'object' ? value as Record<string, string> : {}
  }
  catch {
    return {}
  }
}

/**
 * 渠道更新表单 payload 构造（按 new-api 前端抓包确认的权威形态）。
 *
 * 纪律：PUT /api/channel/ 只接受表单字段集 ——
 *   ✓ id/name/type/base_url/openai_organization/models/group/model_mapping/
 *     priority/weight/test_model/auto_ban/status_code_mapping/tag/remark/
 *     setting/param_override/header_override/settings/other
 *   ✗ 不带 key（不改密钥时不传，避免空值覆盖）
 *   ✗ 不带 channel_info/created_time/test_time/response_time/balance/used_quota/status
 *     （服务器生成字段，携带会导致 ShouldBindJSON 失败 "Invalid parameters"）
 *   ✗ null 一律转空串（another string）
 */
export function toChannelFormPayload(origin: any, overrides: Record<string, any> = {}): Record<string, any> {
  const s = (v: any): string => (v === null || v === undefined ? '' : v)
  return {
    id: origin.id,
    name: origin.name,
    type: origin.type,
    base_url: origin.base_url || '',
    openai_organization: s(origin.openai_organization),
    models: origin.models ?? '',
    group: origin.group || 'default',
    model_mapping: s(origin.model_mapping),
    priority: origin.priority ?? 0,
    weight: origin.weight ?? 0,
    test_model: s(origin.test_model),
    auto_ban: origin.auto_ban ?? 1,
    status_code_mapping: s(origin.status_code_mapping),
    tag: s(origin.tag),
    remark: s(origin.remark),
    setting: origin.setting ?? '',
    param_override: s(origin.param_override),
    header_override: s(origin.header_override),
    settings: origin.settings ?? '',
    other: origin.other ?? null,
    ...overrides,
  }
}

/** 深测五项（详设 C8 / 3.4-5），一期经 new-api 渠道测试接口实现前两项 */
const DEEP_TEST_ITEMS = ['connectivity', 'chat', 'stream', 'usage', 'tools'] as const

interface ChannelTestSummary {
  status: 'untested' | 'pass' | 'fail' | 'incomplete'
  tested_at: string | null
  model: string | null
  latency_ms: number | null
}

/** 上游地址规范化：剥掉尾部 /v1（new-api 调用时自行拼接 /v1/chat/completions） */
export function normalizeBaseUrl(url: string): string {
  return String(url ?? '').trim().replace(/\/v1\/?$/, '')
}

/**
 * 渠道管理服务（C1~C9；v2：类型锁定 OpenAI 兼容，模型目录随渠道配置自动同步）
 *
 * new-api 为权威存储，平台仅包装接口与台账（测试记录 gw_test_records）；
 * 响应一律剔除 key（详设 3.5：接口永不回显凭据）。
 */
@Injectable()
export class ChannelService implements OnModuleInit {
  private readonly logger = new Logger(ChannelService.name)
  private reconciling = false

  constructor(
    private readonly newapiClient: NewapiClientService,
    private readonly modelService: ModelService,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
    @InjectRepository(GwTestRecordEntity)
    private readonly testRecordRepo: Repository<GwTestRecordEntity>,
    private readonly operationLogService: OperationLogService,
    private readonly gatewayAudit: GatewayAuditService,
  ) {}

  /** 启动时回填对账：延迟 15s（等服务就绪与登录会话建立），幂等、失败不阻断 */
  async onModuleInit() {
    setTimeout(() => {
      this.reconcileModels(1, 'system').catch(e => this.logger.warn(`startup model-dir reconcile failed: ${e.message}`))
    }, 15000)
  }

  @Interval(300000)
  async reconcilePeriodically() {
    await this.reconcileModels(0, 'system')
  }

  /** 解析渠道 model_mapping（字符串或对象 → 对象） */
  private parseMapping(raw: unknown): Record<string, string> {
    return channelPublication([], raw).mapping
  }

  /** 响应瘦身：剔除 key/凭据类字段（C1/C2/C3 返回统一走此方法） */
  private sanitize(channel: any) {
    return channel == null ? channel : omit(channel, ['key', 'openai_organization'])
  }

  /**
   * 存量渠道 → 模型目录回填对账（幂等）：
   * 遍历 new-api 全部渠道，逐个调 syncFromChannel 对齐目录。
   * 用于：①启动时（OnModuleInit，v3 前已存在的渠道回填）②对账兜底（外部直改 new-api 渠道配置后的漂移自愈）。
   * best-effort：单渠道失败不中断整体；完整读取渠道清单后清理已删除渠道的关联。
   */
  async reconcileModels(operatorId = 1, source: 'user' | 'system' = 'user'): Promise<{ channels: number, synced: number, failed: number }> {
    if (this.reconciling)
      return { channels: 0, synced: 0, failed: 0 }
    this.reconciling = true
    let failed = 0
    let synced = 0
    let channels = 0
    try {
      const items = await allGatewayChannels(this.newapiClient)
      channels = items.length
      for (const c of items) {
        try {
          const detail = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(c.id))
          if (isEmpty(detail))
            continue
          const publication = channelPublication(detail.models, detail.model_mapping)
          const models = publication.names.join(',')
          let testModel = ''
          try {
            testModel = publication.testModel(detail.test_model)
          }
          catch { /* A removed test selection must not block repairing the channel. */ }
          if (models !== String(detail.models ?? '') || testModel !== String(detail.test_model ?? '')) {
            const payload = toChannelFormPayload(detail, { models, model_mapping: JSON.stringify(publication.mapping), test_model: testModel })
            await this.newapiClient.put(NewapiEndpoint.channelUpdate, payload)
            await this.gatewayAudit.record({
              operatorId: source === 'system' ? 0 : operatorId,
              source,
              category: 'channel',
              action: 'update',
              targetType: 'channel',
              targetId: c.id,
              targetName: detail.name,
              summary: `修复渠道 ${detail.name} 的对外模型名称`,
              beforeData: channelAuditData(detail),
              afterData: channelAuditData(payload),
            })
          }
          const stat = await this.modelService.syncFromChannel(Number(c.id), publication.names, publication.mapping, operatorId, source, detail.name)
          if (stat.created || stat.removed || stat.updated)
            synced++
          if (stat.failures?.length) {
            failed++
            this.logger.warn(`reconcileModels channel ${c.id} pricing incomplete: ${JSON.stringify(stat.failures)}`)
          }
        }
        catch (e: any) {
          failed++
          this.logger.warn(`reconcileModels channel ${c.id}(${c.name}) failed: ${e.message}`)
        }
      }
      // Also repair deletions made directly in new-api, or a previous partial delete.
      // Only run after a complete channel-list fetch; failed pagination must never revoke grants.
      const liveIds = new Set(items.map(c => Number(c.id)))
      const registered = await this.modelRepo.createQueryBuilder('m').where('1=1').getMany()
      const missingIds = new Set(registered.flatMap(model => model.channelIds ?? []).filter(id => !liveIds.has(id)))
      const confirmedIds = missingIds.size
        ? new Set((await allGatewayChannels(this.newapiClient)).map(c => Number(c.id)))
        : liveIds
      for (const id of missingIds) {
        try {
          // Confirm against a second complete list; a missing-channel detail is an API error.
          if (confirmedIds.has(id))
            continue
          await this.modelService.unbindChannel(id, source === 'system' ? 0 : operatorId)
          synced++
        }
        catch (e: any) {
          failed++
          this.logger.warn(`reconcileModels deleted channel ${id} failed: ${e.message}`)
        }
      }
      if (channels)
        this.logger.log(`model-dir reconcile: channels=${channels} changed=${synced} failed=${failed}`)
    }
    catch (e: any) {
      // 启动期 new-api 不可达（如本机先起、服务器后起）：整体跳过，下轮对账再补
      this.logger.warn(`model-dir reconcile aborted: ${e.message}`)
      failed++
    }
    finally {
      this.reconciling = false
    }
    return { channels, synced, failed }
  }

  /** C1 列表 */
  async list(dto: { page?: number, pageSize?: number, name?: string, status?: number, type?: number }) {
    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    const hasFilter = !!dto.name || dto.status != null || dto.type != null
    const first = await this.newapiClient.get<any>(NewapiEndpoint.channelList, {
      p: hasFilter ? 1 : page,
      page_size: hasFilter ? 100 : pageSize,
    })
    let items: any[] = first?.items ?? []
    let filteredTotal = first?.total ?? items.length
    if (hasFilter) {
      const remoteTotal = Number(first?.total ?? items.length)
      const pages = Math.min(Math.ceil(remoteTotal / 100), 100)
      for (let current = 2; current <= pages; current++) {
        const next = await this.newapiClient.get<any>(NewapiEndpoint.channelList, { p: current, page_size: 100 })
        const nextItems = next?.items ?? []
        items.push(...nextItems)
        if (!nextItems.length)
          break
      }
      if (dto.name)
        items = items.filter(c => String(c?.name ?? '').toLowerCase().includes(dto.name!.toLowerCase()))
      if (dto.status != null)
        items = items.filter(c => Number(c?.status) === Number(dto.status))
      if (dto.type != null)
        items = items.filter(c => Number(c?.type) === Number(dto.type))
      filteredTotal = items.length
      const start = (page - 1) * pageSize
      items = items.slice(start, start + pageSize)
    }
    const summaries = await this.latestTestSummaries(items.map(c => Number(c.id)))
    return {
      items: items.map(c => ({ ...this.sanitize(c), test_summary: summaries.get(Number(c.id)) ?? {
        status: 'untested',
        tested_at: null,
        model: null,
        latency_ms: null,
      } })),
      page,
      page_size: pageSize,
      total: hasFilter ? filteredTotal : first?.total ?? items.length,
    }
  }

  /** 同一次深测的五条记录共享 testedAt；只汇总最近一轮，不混入以前的成功项。 */
  private async latestTestSummaries(channelIds: number[]): Promise<Map<number, ChannelTestSummary>> {
    const summaries = new Map<number, ChannelTestSummary>()
    if (!channelIds.length)
      return summaries
    const query = this.testRecordRepo.createQueryBuilder('t')
    const latestTime = query.subQuery()
      .select('MAX(latest.testedAt)')
      .from(GwTestRecordEntity, 'latest')
      .where('latest.channelId = t.channelId')
      .getQuery()
    const records = await query
      .where('t.channelId IN (:...channelIds)', { channelIds })
      .andWhere(`t.testedAt = ${latestTime}`)
      .orderBy('t.channelId', 'ASC')
      .addOrderBy('t.id', 'DESC')
      .getMany()
    const batches = new Map<number, Map<string, GwTestRecordEntity>>()
    for (const record of records) {
      const batch = batches.get(record.channelId) ?? new Map<string, GwTestRecordEntity>()
      if (!batch.has(record.testType))
        batch.set(record.testType, record)
      batches.set(record.channelId, batch)
    }
    for (const [channelId, batch] of batches) {
      const chat = batch.get('chat')
      const failed = [...batch.values()].some(record => record.result === 'fail')
      const passed = DEEP_TEST_ITEMS.every(type => batch.has(type))
        && batch.get('connectivity')?.result === 'pass' && chat?.result === 'pass'
      const latest = [...batch.values()][0]
      summaries.set(channelId, {
        status: failed ? 'fail' : passed ? 'pass' : 'incomplete',
        tested_at: latest.testedAt.toISOString(),
        model: typeof chat?.detail?.model === 'string' ? chat.detail.model : null,
        latency_ms: chat?.result === 'pass' ? chat.latencyMs : null,
      })
    }
    return summaries
  }

  /** C2 详情（含映射与模型数，剔除 key） */
  async detail(id: number) {
    const channel = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id))
    if (isEmpty(channel))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)
    const models = String(channel?.models ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    let mapping: Record<string, string> = {}
    if (channel?.model_mapping) {
      try {
        mapping = typeof channel.model_mapping === 'string'
          ? JSON.parse(channel.model_mapping)
          : channel.model_mapping
      }
      catch {
        mapping = {}
      }
    }
    // 平台侧登记状态（提供该模型的渠道关联计数）
    const registered = await this.modelRepo
      .createQueryBuilder('m')
      .where('m.channel_ids @> :cid::jsonb', { cid: JSON.stringify([id]) })
      .getCount()
    return {
      ...this.sanitize(channel),
      model_count: models.length,
      model_mapping_parsed: mapping,
      platform_registered_models: registered,
    }
  }

  /** C3 创建（保存后自动同步模型目录；new-api v24 起 AddChannel 要求嵌套 channel 结构） */
  async create(dto: ChannelCreateDto, uid: number) {
    const publication = channelPublication(dto.models, dto.model_mapping)
    if (!publication.names.length)
      throw new BusinessException('5002:请至少配置一个对外模型或模型映射')
    const channel: Record<string, any> = {
      name: dto.name,
      type: dto.type ?? 1, // v3 仅 OpenAI 兼容
      base_url: normalizeBaseUrl(dto.base_url),
      key: dto.key,
      models: publication.names.join(','),
      model_mapping: JSON.stringify(publication.mapping),
      test_model: publication.testModel(dto.test_model),
      group: 'default',
      priority: dto.priority ?? 0,
      weight: dto.weight ?? 0,
      tag: dto.tag ?? 'platform-managed',
    }
    if (dto.remark)
      channel.remark = dto.remark
    // 初始状态直接落库（1 启用 / 2 手动禁用）：新建渠道不在 new-api 内存缓存，
    // 创建后立即调 status 接口会因 CacheGetChannel 未命中而 no-op（响应仍 success）
    channel.status = dto.status ?? CHANNEL_STATUS.ENABLED
    // AddChannelRequest{ channel, mode }；单 key 渠道 mode='single'
    const data = await this.newapiClient.post<any>(NewapiEndpoint.channelCreate, { channel, mode: 'single' })
    // new-api 创建响应不定型：兜底按名称检索
    const id = Number(data?.id ?? data)
    if (id > 0) {
      await this.gatewayAudit.record({
        operatorId: uid,
        category: 'channel',
        action: 'create',
        targetType: 'channel',
        targetId: id,
        targetName: dto.name,
        summary: `创建渠道 ${dto.name}`,
        afterData: channelAuditData(channel, true),
      })
      const model_sync = await this.syncModelsAfterSave(id, channel, uid)
      await this.operationLogService.create({
        operatorId: uid,
        module: 'channel',
        action: 'create',
        targetType: 'channel',
        targetId: String(id),
        targetName: dto.name,
        summary: `创建渠道 ${dto.name}`,
      })
      return { id, model_sync }
    }
    const list = await allGatewayChannels(this.newapiClient)
    const hit = list.find((c: any) => c.name === dto.name)
    if (!hit)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
    const hid = Number(hit.id)
    await this.gatewayAudit.record({
      operatorId: uid,
      category: 'channel',
      action: 'create',
      targetType: 'channel',
      targetId: hid,
      targetName: dto.name,
      summary: `创建渠道 ${dto.name}`,
      afterData: channelAuditData(channel, true),
    })
    const model_sync = await this.syncModelsAfterSave(hid, channel, uid)

    await this.operationLogService.create({
      operatorId: uid,
      module: 'channel',
      action: 'create',
      targetType: 'channel',
      targetId: String(hid),
      targetName: dto.name,
      summary: `创建渠道 ${dto.name}`,
    })
    return { id: hid, model_sync }
  }

  /** 渠道保存后同步模型目录（models + mapping 取保存后的最终值） */
  private async syncModelsAfterSave(channelId: number, payload: Record<string, any>, uid: number) {
    const models = String(payload.models ?? '').split(',').map(s => s.trim()).filter(Boolean)
    try {
      const result = await this.modelService.syncFromChannel(channelId, models, this.parseMapping(payload.model_mapping), uid, 'user', payload.name)
      return { status: result.failures?.length ? 'incomplete' as const : 'complete' as const, failures: result.failures ?? [] }
    }
    catch (error: any) {
      this.logger.warn(`saved channel ${channelId} model sync failed: ${error.message}`)
      return { status: 'incomplete' as const, failures: models.map(model => ({ model, message: error.message || '模型目录或计价同步失败' })) }
    }
  }

  /** C4 更新（地址/认证/映射变更返回 retest_required；保存后自动同步模型目录） */
  async update(id: number, dto: ChannelUpdateDto, uid: number) {
    const origin = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id))
    if (isEmpty(origin))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)

    const publication = channelPublication(dto.models ?? origin.models, dto.model_mapping ?? origin.model_mapping, Object.keys(auditModelMapping(origin.model_mapping)))
    if (!publication.names.length)
      throw new BusinessException('5002:请至少配置一个对外模型或模型映射')

    const changed
      = (dto.base_url !== undefined && normalizeBaseUrl(dto.base_url) !== origin.base_url)
        || (dto.key !== undefined && dto.key !== '' && dto.key !== origin.key)
        || (dto.model_mapping !== undefined && dto.model_mapping !== origin.model_mapping)
        || publication.names.join(',') !== origin.models
    const credentialChanged = dto.key !== undefined && dto.key !== '' && dto.key !== origin.key

    let testModel = ''
    if (dto.test_model !== undefined) {
      testModel = publication.testModel(dto.test_model)
    }
    else {
      try {
        testModel = publication.testModel(origin.test_model)
      }
      catch { /* Clear an obsolete selection when the old model was removed. */ }
    }

    const payload = toChannelFormPayload(origin, {
      ...(dto.name !== undefined ? { name: dto.name } : null),
      ...(dto.type !== undefined ? { type: dto.type } : null),
      ...(dto.base_url !== undefined ? { base_url: normalizeBaseUrl(dto.base_url) } : null),
      models: publication.names.join(','),
      model_mapping: JSON.stringify(publication.mapping),
      test_model: testModel,
      ...(dto.remark !== undefined ? { remark: dto.remark } : null),
      ...(dto.priority !== undefined ? { priority: dto.priority } : null),
      ...(dto.weight !== undefined ? { weight: dto.weight } : null),
      ...(dto.key !== undefined && dto.key !== '' ? { key: dto.key } : null),
    })
    await this.newapiClient.put(NewapiEndpoint.channelUpdate, payload)

    await this.gatewayAudit.record({
      operatorId: uid,
      category: 'channel',
      action: 'update',
      targetType: 'channel',
      targetId: id,
      targetName: payload.name,
      summary: `更新渠道 ${payload.name}`,
      beforeData: channelAuditData(origin),
      afterData: channelAuditData(payload, credentialChanged, dto.remark !== undefined && dto.remark !== origin.remark),
    })

    // 模型目录同步（models/mapping 取保存后的最终值）
    const model_sync = await this.syncModelsAfterSave(id, payload, uid)

    await this.operationLogService.create({
      operatorId: uid,
      module: 'channel',
      action: 'update',
      targetType: 'channel',
      targetId: String(id),
      targetName: dto.name ?? origin?.name,
      summary: `更新渠道 ${dto.name ?? origin?.name ?? '未记录名称的渠道'}`,
    })

    return { retest_required: changed, model_sync }
  }

  /** C5 启停（专用状态接口，表单 GET 抉实；操作原因写入审计日志） */
  async toggle(id: number, enabled: boolean, operatorId: number, reason?: string): Promise<void> {
    const origin = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id))
    if (isEmpty(origin))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)
    const next = enabled ? CHANNEL_STATUS.ENABLED : CHANNEL_STATUS.DISABLED_MANUAL
    if (origin.status === next)
      return
    await this.newapiClient.post(NewapiEndpoint.channelStatus(id), { status: next })

    // 回读校验：new-api 的 status 接口对不在内存缓存的渠道会 no-op 且仍返回 success，
    // 不校验会出现「提示成功但状态未变」的假成功
    const after = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id))
    if (Number(after?.status) !== next)
      throw new BusinessException('5002:渠道状态未生效（new-api 渠道缓存尚未同步该渠道），请稍后重试')

    await this.gatewayAudit.record({
      operatorId,
      category: 'channel',
      action: enabled ? 'enable' : 'disable',
      targetType: 'channel',
      targetId: id,
      targetName: origin.name,
      summary: `${enabled ? '启用' : '停用'}渠道 ${origin.name ?? '未记录名称的渠道'}`,
      reason,
      beforeData: { status: origin.status },
      afterData: { status: after.status },
    })

    await this.operationLogService.create({
      operatorId,
      module: 'channel',
      action: enabled ? 'enable' : 'disable',
      targetType: 'channel',
      targetId: String(id),
      targetName: origin?.name,
      summary: `${enabled ? '启用' : '停用'}渠道 ${origin?.name ?? '未记录名称的渠道'}${reason ? `：${reason}` : ''}`,
      detail: { reason: reason ?? null },
    })
  }

  /** C6 删除（解除该渠道与所有模型关联；无渠道关联的模型条目一并删除；需二次确认） */
  async remove(id: number, operatorId: number, reason?: string): Promise<void> {
    const origin = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id)).catch(() => null)
    await this.newapiClient.delete(NewapiEndpoint.channelDelete(id))
    await this.gatewayAudit.record({
      operatorId,
      category: 'channel',
      action: 'delete',
      targetType: 'channel',
      targetId: id,
      targetName: origin?.name ?? '未记录名称的渠道',
      summary: `删除渠道 ${origin?.name ?? '未记录名称的渠道'}`,
      reason,
      beforeData: origin ? channelAuditData(origin) : null,
    })
    await this.modelService.unbindChannel(id, operatorId, origin?.name)

    await this.operationLogService.create({
      operatorId,
      module: 'channel',
      action: 'delete',
      targetType: 'channel',
      targetId: String(id),
      targetName: origin?.name,
      summary: `删除渠道 ${origin?.name ?? '未记录名称的渠道'}${reason ? `：${reason}` : ''}`,
      detail: { reason: reason ?? null },
    })
  }

  /** 直连上游探测模型清单（{base_url}/v1/models，新增/编辑渠道通用） */
  async probeModels(dto: ProbeModelsDto): Promise<string[]> {
    const base = normalizeBaseUrl(dto.base_url)
    let resp: any
    try {
      resp = await axios.get(`${base}/v1/models`, {
        headers: { Authorization: `Bearer ${dto.key}` },
        timeout: 10000,
        proxy: false, // 内网直连，禁用环境变量代理
      })
    }
    catch (e: any) {
      this.logger.warn(`probe models failed (${base}/v1/models): ${e.message}`)
      throw new BusinessException(`5002:上游模型探测失败：${e.message?.slice(0, 120) || '网络错误'}`)
    }
    const data = resp?.data
    if (!Array.isArray(data?.data)) {
      this.logger.warn(`probe models unexpected payload from ${base}/v1/models`)
      return []
    }
    const ids = data.data
      .map((m: any) => (typeof m === 'string' ? m : m?.id))
      .filter((v: any): v is string => typeof v === 'string' && v.length > 0)
    this.logger.log(`probe ${base} models: ${ids.length}`)
    return ids
  }

  /**
   * 保存前预测试（v3）：直连上游 {base_url}/v1/chat/completions 发一条真实对话。
   * 与 probe 同模式不经 new-api——创建渠道尚未保存、或编辑中地址/key 未落库时均可测；
   * 返回是否连通 + 延迟 + 上游错误原因（OpenAI 风格 error.message）。
   */
  async testRemote(dto: ProbeModelsDto & { model?: string, model_mapping?: string }): Promise<{ ok: boolean, latency_ms?: number, message: string, model?: string, upstream_model?: string }> {
    const base = normalizeBaseUrl(dto.base_url)
    const model = dto.model?.trim()
    if (!model)
      throw new BusinessException(`5002:请先选择测试模型`)
    const upstreamModel = channelPublication([model], dto.model_mapping).resolve(model)
    const start = Date.now()
    try {
      const resp = await axios.post(
        `${base}/v1/chat/completions`,
        {
          model: upstreamModel,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 8,
        },
        {
          headers: { 'Authorization': `Bearer ${dto.key}`, 'Content-Type': 'application/json' },
          timeout: 15000,
          proxy: false, // 内网直连，禁用环境变量代理
        },
      )
      const latencyMs = Date.now() - start
      const text = resp?.data?.choices?.[0]?.message?.content
      this.logger.log(`testRemote ${base} model=${model} ok in ${latencyMs}ms`)
      return {
        ok: true,
        latency_ms: latencyMs,
        model,
        upstream_model: upstreamModel,
        message: text ? `上游已回复：${String(text).slice(0, 80)}` : '连接正常（上游无回复内容）',
      }
    }
    catch (e: any) {
      const latencyMs = Date.now() - start
      const apiMsg = e?.response?.data?.error?.message ?? e?.response?.data?.message
      const reason = (apiMsg || e.message || '网络错误').slice(0, 160)
      this.logger.warn(`testRemote ${base} model=${model} failed: ${reason}`)
      return { ok: false, latency_ms: latencyMs, model, upstream_model: upstreamModel, message: reason }
    }
  }

  /**
   * C8 深度测试（五项）
   *
   * 一期实现：connectivity + chat 经 new-api 渠道测试接口（真实发一条对话）；
   * stream/usage/tools 因不经渠道明文 key 无法中继，记 skipped（detail 说明），
   * 后续经网关侧调用链补齐。
   */
  async deepTest(id: number, uid: number, model?: string) {
    const channel = await this.newapiClient.get<any>(NewapiEndpoint.channelDetail(id))
    if (isEmpty(channel))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)

    const testModel = model
      ?? channel.test_model
      ?? String(channel.models ?? '').split(',').map(s => s.trim()).filter(Boolean)[0]

    let ok = false
    let message = ''
    let latencyMs: number | null = null
    try {
      const params = testModel ? { model: testModel } : undefined
      // 注意：test 接口的 time/success 为顶级字段，须用 raw 模式取原始响应体；
      // 上游不可达时 new-api 侧可能等满自身超时，这里放宽到 35s（详设：深测单步 35s）
      const result = await this.newapiClient.getRaw<any>(NewapiEndpoint.channelTest(id), params, 35000)
      ok = result?.success === true
      message = String(result?.message || (ok ? '' : '上游渠道测试未明确成功，请检查地址、凭据和响应'))
      if (typeof result?.time === 'number')
        latencyMs = Math.round(result.time * 1000)
    }
    catch (e: any) {
      ok = false
      message = String(e?.message || '上游渠道测试请求失败')
    }

    const now = new Date()
    const rows = DEEP_TEST_ITEMS.map((item) => {
      let result: 'pass' | 'fail' | 'skipped'
      let detail: Record<string, any>
      if (item === 'connectivity') {
        // new-api 管理接口可达不代表上游可用；以真实渠道测试结果为准。
        result = ok ? 'pass' : 'fail'
        detail = { ok, message: message.slice(0, 500), model: testModel }
      }
      else if (item === 'chat') {
        result = ok ? 'pass' : 'fail'
        detail = { ok, message: message.slice(0, 500), model: testModel }
      }
      else {
        result = 'skipped'
        detail = { reason: '一期经 new-api 渠道测试接口实现，未中继流式/用量/工具调用' }
      }
      return this.testRecordRepo.create({
        channelId: id,
        testType: item,
        result,
        latencyMs: item === 'chat' ? latencyMs : null,
        detail,
        testedBy: uid,
        testedAt: now,
      })
    })
    const saved = await this.testRecordRepo.save(rows)

    return {
      all_pass: ok,
      items: saved.map(r => ({ test_type: r.testType, result: r.result, latency_ms: r.latencyMs, detail: r.detail })),
      retest_model: testModel,
    }
  }

  /** C9 测试历史 */
  async testHistory(channelId: number, dto: { page?: number, pageSize?: number, test_type?: string }) {
    const qb = this.testRecordRepo
      .createQueryBuilder('t')
      .where('t.channel_id = :channelId', { channelId })
      .orderBy('t.tested_at', 'DESC')
    if (dto.test_type)
      qb.andWhere('t.test_type = :type', { type: dto.test_type })
    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    const [items, total] = await qb
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()
    return { items, total, page, page_size: pageSize }
  }
}
