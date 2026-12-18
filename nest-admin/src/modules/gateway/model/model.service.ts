import { Injectable, Logger } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'

import { isEmpty, isEqual } from 'lodash'

import { DataSource, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'

import { ErrorEnum } from '~/constants/error-code.constant'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'

import { GatewayAuditService } from '../audit/gateway-audit.service'
import { allGatewayChannels, channelPublication } from '../channel/channel-models'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwModelGrantEntity } from '../entities/gw-model-grant.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { NewapiEndpoint } from '../gateway.constant'
import { GwConvergeService } from '../key/gw-converge.service'
import { NewapiClientService } from '../lib/newapi-client.service'
import { NewapiDbService } from '../lib/newapi-db.service'

/** new-api 人民币计价：汇率取运行配置 USDExchangeRate（本项目初始化设置为 1，即 1 元 = 1 美元、表达式系数直接为元/百万） */
export const DEFAULT_USD_RATE = 1

/** 渠道模型进目录时的默认人民币计价（元/百万 tokens，与现有环境模型口径一致，可改） */
export const DEFAULT_MODEL_PRICE = { input_yuan: 2, output_yuan: 10 }

export interface ModelSyncFailure {
  model: string
  message: string
}

export interface ModelSyncResult {
  created: number
  removed: number
  skipped: number
  updated: number
  failures?: ModelSyncFailure[]
}

interface BillingSnapshot {
  entries: Record<string, PricingEntry>
  usd_rate: number
}

interface PricingEntry {
  model_name: string
  version: string
  configured: Record<string, any>
  effective: Record<string, any>
}

interface EnginePricingSnapshot {
  entries: PricingEntry[]
  options: Record<string, string>
}

/**
 * 模型目录服务（v3：渠道驱动 + 人民币计价）
 *
 * 目录条目随渠道配置自动同步（channel create/update 调 syncFromChannel）；
 * 计价为人民币口径（元/百万 tokens），写回 new-api 的 tiered billing_expr。
 * 汇率取运行配置 USDExchangeRate（本项目初始化为 1：表达式系数即为元/百万，
 * new-api 内部按 USD 计费、前端按汇率折算显示，汇率 1 时两者一致）。
 * 平台侧唯一管理动作 = 修改计价（updatePrice，人民币）。
 */
@Injectable()
export class ModelService {
  private readonly logger = new Logger(ModelService.name)

  constructor(
    private readonly newapiClient: NewapiClientService,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly operationLogService: OperationLogService,
    private readonly gatewayAudit: GatewayAuditService,
    private readonly convergeService: GwConvergeService,
    private readonly newapiDb: NewapiDbService,
  ) {}

  // ---------------- 计价（人民币，new-api 权威） ----------------

  private async readUsdRate(): Promise<number> {
    const data = await this.newapiClient.get<any>('/api/option/')
    const items = Array.isArray(data) ? data : []
    const value = Number(items.find(item => item.key === 'USDExchangeRate')?.value)
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_USD_RATE
  }

  private async readBillingSnapshot(): Promise<BillingSnapshot> {
    const [snapshot, rate] = await Promise.all([
      this.newapiClient.get<EnginePricingSnapshot>(NewapiEndpoint.optionModelPricing),
      this.readUsdRate(),
    ])
    return { entries: Object.fromEntries(this.pricingEntries(snapshot).map(entry => [entry.model_name, entry])), usd_rate: rate }
  }

  private async readPricingEntry(name: string): Promise<PricingEntry> {
    const snapshot = await this.newapiClient.get<EnginePricingSnapshot>(NewapiEndpoint.optionModelPricing, { model: name })
    const entry = this.pricingEntries(snapshot).find(item => item.model_name === name)
    if (!entry?.version || !entry.configured || !entry.effective)
      throw new BusinessException('5002:无法读取模型计价版本，请刷新后重试')
    return entry
  }

  /** 引擎快照的 options 包含内置及自定义倍率，不包含 SelfUseMode 的合成兜底价。 */
  private pricingEntries(snapshot: EnginePricingSnapshot): PricingEntry[] {
    let ratios: Record<string, number>
    try {
      ratios = JSON.parse(snapshot?.options?.ModelRatio)
      if (!Array.isArray(snapshot?.entries) || !ratios || typeof ratios !== 'object' || Array.isArray(ratios))
        throw new Error('invalid snapshot')
    }
    catch {
      throw new BusinessException('5002:无法核实引擎真实计价配置，请稍后重试')
    }
    return snapshot.entries.map((entry) => {
      // Match the engine's legacy pricing aliases; never infer a fallback from
      // the numeric value 37.5, which may also be an intentional real price.
      const name = this.legacyPricingName(entry.model_name)
      const effective = { ...entry.effective }
      delete effective.ModelRatio
      if (Object.hasOwn(ratios, name)) {
        if (!Number.isFinite(ratios[name]) || ratios[name] < 0)
          throw new BusinessException(`5002:模型 ${entry.model_name} 的引擎计价配置无效`)
        effective.ModelRatio = ratios[name]
      }
      return { ...entry, effective }
    })
  }

  private legacyPricingName(name: string) {
    const thinking = name.match(/^(gemini-2\.5-(?:flash-lite|flash|pro)).*-thinking-/)
    if (thinking)
      return `${thinking[1]}-thinking-*`
    if (name.startsWith('gpt-4-gizmo'))
      return 'gpt-4-gizmo-*'
    if (name.startsWith('gpt-4o-gizmo'))
      return 'gpt-4o-gizmo-*'
    return name
  }

  private async hasConfiguredPrice(entry: PricingEntry, mode: string) {
    if (mode === 'expression' || mode === 'tiered') {
      const expression = entry.configured['billing_setting.billing_expr']
      return typeof expression === 'string' && !!expression.trim()
    }
    // The engine merges legacy defaults into its configured snapshot when an option map
    // is absent. Check the saved map to distinguish this from an explicit price.
    const option = mode === 'per_call' ? 'ModelPrice' : 'ModelRatio'
    const [{ configured }] = await this.newapiDb.query<{ configured: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM options
        WHERE key = $1 AND jsonb_typeof(value::jsonb -> $2::text) = 'number'
      ) AS configured
    `, [option, this.legacyPricingName(entry.model_name)])
    return configured
  }

  /** 解析单个模型的人民币计价（元/百万 tokens）。tiered 优先，倍率兜底。 */
  private resolveModel(name: string, snap: BillingSnapshot): Record<string, any> | null {
    const rate = snap.usd_rate || DEFAULT_USD_RATE
    const entry = snap.entries[name]
    const effective = entry?.effective
    if (!effective)
      return null
    const meta = { version: entry.version }
    const expr = effective['billing_setting.billing_expr']
    if (effective['billing_setting.billing_mode'] === 'tiered_expr' && typeof expr === 'string' && expr.trim()) {
      // Only reduce our complete flat expression. Other expressions stay explicit;
      // extracting the first p/c terms would misrepresent tiers and cache pricing.
      const simple = expr.match(/^\s*(?:v1:)?tier\(\s*"[^"\n]*"\s*,\s*p\s*\*\s*([\d.eE+-]+)\s*\+\s*c\s*\*\s*([\d.eE+-]+)\s*\)\s*$/)
      if (simple && [Number(simple[1]), Number(simple[2])].every(value => Number.isFinite(value) && value >= 0))
        return { ...meta, input_yuan: round(Number(simple[1]) * rate, 12), output_yuan: round(Number(simple[2]) * rate, 12), mode: 'tiered', expr }
      return { ...meta, mode: 'expression', expr }
    }
    if (typeof effective.ModelPrice === 'number')
      return { ...meta, mode: 'per_call', per_request_yuan: round(effective.ModelPrice * rate, 12) }
    const r = effective.ModelRatio
    const cr = effective.CompletionRatio ?? 1
    if (typeof r === 'number')
      return { ...meta, input_yuan: round(r * 2 * rate, 12), output_yuan: round(r * cr * 2 * rate, 12), mode: 'ratio' }
    return null
  }

  /** 计算某模型当前真实人民币计价（列表/详情展示用） */
  private async resolvePricingFor(name: string): Promise<Record<string, any> | null> {
    try {
      const snap = await this.readBillingSnapshot()
      return this.resolveModel(name, snap)
    }
    catch (e: any) {
      this.logger.warn(`resolve pricing for ${name} failed: ${e.message}`)
      return null
    }
  }

  /**
   * 写回人民币计价到 new-api（tiered billing_expr）：
   * 表达式系数 = 元/百万 ÷ 汇率（USDExchangeRate，本项目=1，即系数直接为元/百万）
   */
  async writePricing(displayName: string, price: { input_yuan: number, output_yuan?: number, expected_version?: string }) {
    if (![price.input_yuan, price.output_yuan ?? price.input_yuan].every(value => Number.isFinite(value) && value >= 0))
      throw new BusinessException('5002:模型单价必须是不小于零的有限数字')
    const [entry, rate] = await Promise.all([this.readPricingEntry(displayName), this.readUsdRate()])
    if (price.expected_version !== undefined && price.expected_version !== entry.version)
      throw new BusinessException('5002:模型价格已被修改，请刷新后重试')
    const inUsd = round(price.input_yuan / rate, 12)
    const outUsd = round((price.output_yuan ?? price.input_yuan) / rate, 12)
    const exprValue = `tier("base", p * ${inUsd} + c * ${outUsd})`

    await this.newapiClient.patch(NewapiEndpoint.optionModelPricing, {
      changes: [{
        model_name: displayName,
        expected_version: entry.version,
        pricing: { ...entry.configured, 'billing_setting.billing_expr': exprValue, 'billing_setting.billing_mode': 'tiered_expr' },
      }],
    })
    const saved = await this.readPricingEntry(displayName)
    const resolved = this.resolveModel(displayName, { entries: { [displayName]: saved }, usd_rate: rate })
    if (!resolved)
      throw new BusinessException('5002:模型计价写入后校验失败，请刷新后重试')
    const snapshot = {
      ...resolved,
      synced_at: new Date().toISOString(),
    }
    this.logger.log(`pricing ${displayName} -> ${exprValue}`)
    return snapshot
  }

  private async initializePricing(name: string, firstPublication: boolean) {
    const [entry, rate] = await Promise.all([this.readPricingEntry(name), this.readUsdRate()])
    const resolveExisting = async (pricing: PricingEntry) => {
      const price = this.resolveModel(name, { entries: { [name]: pricing }, usd_rate: rate })
      if (price && firstPublication && !await this.hasConfiguredPrice(pricing, price.mode))
        return null
      return price
    }
    const existing = await resolveExisting(entry)
    if (existing)
      return { ...existing, synced_at: new Date().toISOString() }
    try {
      return await this.writePricing(name, { ...DEFAULT_MODEL_PRICE, expected_version: entry.version })
    }
    catch (error) {
      // Another administrator may have configured the model after our read;
      // an uncertain write may also have committed. Never overwrite that price.
      const current = await this.readPricingEntry(name)
      const resolved = await resolveExisting(current)
      if (resolved)
        return { ...resolved, synced_at: new Date().toISOString() }
      throw error
    }
  }

  // ---------------- M1 列表 ----------------

  /** 批量附渠道名 / 上游名 / 实时计价（列表与「我的模型」共用） */
  private async decorateModels(items: GwModelEntity[]) {
    // 附渠道名（批量取一次渠道列表）
    let channelInfo: Record<number, { id: number, name: string, status: number | null }> = {}
    try {
      const data = await allGatewayChannels(this.newapiClient)
      channelInfo = Object.fromEntries(
        data.map(c => [Number(c.id), { id: Number(c.id), name: c.name, status: c.status == null ? null : Number(c.status) }]),
      )
    }
    catch {
      // F1 降级：渠道名缺失不阻断模型列表
    }

    // 人民币计价（批量取一次 billing 快照统一解析；失败降级用库内快照）
    let snap: BillingSnapshot | null = null
    try {
      snap = await this.readBillingSnapshot()
    }
    catch {
      snap = null
    }
    return items.map((m) => {
      const resolved = snap ? this.resolveModel(m.displayName, snap) : null
      // 实时解析优先（new-api 权威）；合并库内快照的 synced_at/expr 展示
      const price = snap
        ? (resolved ? { ...resolved, synced_at: m.price?.synced_at } : null)
        : { ...m.price, stale: true }
      const cids = Array.isArray(m.channelIds) ? m.channelIds : []
      const channels = cids.map(id => channelInfo[id] ?? { id, name: `#${id}`, status: null })
      const channel_names = channels.map(channel => channel.name)
      const routes = cids.map(channelId => ({
        channel_id: channelId,
        channel_name: channelInfo[channelId]?.name ?? `#${channelId}`,
        upstream_name: m.upstreamMap?.[String(channelId)] ?? m.displayName,
      }))
      const upstreamName = routes[0]?.upstream_name ?? m.displayName
      return {
        ...m,
        price,
        channelIds: cids,
        upstreamName,
        channel_names,
        channels,
        channel_name: channel_names[0] ?? null,
        routes,
      }
    })
  }

  /** 模型列表（管理全量，附渠道名与人民币计价） */
  async list(dto: { page?: number, pageSize?: number, display_name?: string, channel_id?: number, status?: string, vendor?: string }) {
    const qb = this.modelRepo
      .createQueryBuilder('m')
      .orderBy('m.id', 'DESC')
      .where('1=1')
    if (dto.display_name)
      qb.andWhere('m.display_name ILIKE :name', { name: `%${dto.display_name}%` })
    if (dto.channel_id)
      // channel_ids jsonb 数组包含（v5 多渠道共享）
      qb.andWhere('m.channel_ids @> :cid::jsonb', { cid: JSON.stringify([dto.channel_id]) })
    if (dto.status)
      qb.andWhere('m.status = :st', { st: dto.status })
    if (dto.vendor)
      qb.andWhere('m.vendor = :v', { v: dto.vendor })

    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    const [items, total] = await qb
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    return {
      items: await this.decorateModels(items),
      total,
      page,
      page_size: pageSize,
    }
  }

  /**
   * 我的可用模型（M1-self，普通用户视角）
   *
   * 有效集口径与 GrantService.effective 一致：
   *   (用户直授 ∪ 角色直授) ∩ (模型启用 ∩ 账户已初始化)。
   * 返回渠道名 / 上游模型名 / 协议类型，供「模型服务 → 我的模型」面板展示；
   * 控制器校验我的模型或调用日志查看权限；无需 gw:model:view。
   * account_ready=false 时提示额度账户未初始化。
   */
  async listMine(userId: number, dto: { page?: number, pageSize?: number, display_name?: string }) {
    // 1) 用户直授 ∪ 角色直授（active 且未过期）
    const rows = await this.dataSource.query(
      `select distinct g.model_id
         from gw_model_grants g
        where g.status = 'active'
          and (g.expires_at is null or g.expires_at > now())
          and (
            (g.subject_type = 'USER' and g.subject_id = $1)
            or (g.subject_type = 'ROLE' and g.subject_id in (
                  select ur.role_id from sys_user_roles ur where ur.user_id = $1
                ))
          )`,
      [userId],
    )
    const modelIds = rows.map((r: any) => Number(r.model_id))

    // 2) 账户初始化状态（未开通 → 授权暂不生效）
    const account = await this.dataSource.getRepository(GwAccountEntity).findOne({
      where: { userId },
      select: { id: true, userId: true, initStatus: true },
    })
    const accountReady = account?.initStatus === 'initialized'

    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    if (!modelIds.length || !accountReady)
      return { items: [], total: 0, page, page_size: pageSize, account_ready: accountReady }

    // 3) 模型启用 + 名称搜索 + 分页
    const qb = this.modelRepo
      .createQueryBuilder('m')
      .where('m.id IN (:...ids)', { ids: modelIds })
      .andWhere('m.status = :st', { st: 'enabled' })
    if (dto.display_name)
      qb.andWhere('m.display_name ILIKE :name', { name: `%${dto.display_name}%` })
    qb.orderBy('m.id', 'DESC')
    const [items, total] = await qb
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    return {
      items: await this.decorateModels(items),
      total,
      page,
      page_size: pageSize,
      account_ready: accountReady,
    }
  }

  /** 模型详情（含渠道列表与人民币计价） */
  async detail(id: number) {
    const model = await this.modelRepo.findOneBy({ id })
    if (isEmpty(model))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)
    const cids = Array.isArray(model.channelIds) ? model.channelIds : []
    // 渠道信息：批量取一次渠道列表匹配（降级：仅 id）
    let channels: Array<{ id: number, name: string, status: number | null, base_url: string | null }> = []
    try {
      const data = await allGatewayChannels(this.newapiClient)
      const byId = Object.fromEntries(data.map(c => [Number(c.id), c]))
      channels = cids.map((cid) => {
        const c = byId[cid]
        return c
          ? { id: Number(c.id), name: c.name, status: c.status, base_url: c.base_url }
          : { id: cid, name: `#${cid}`, status: null, base_url: null }
      })
    }
    catch {
      channels = cids.map(cid => ({ id: cid, name: `#${cid}`, status: null, base_url: null }))
    }
    const price = await this.resolvePricingFor(model.displayName)
    const upstreamName = cids[0] != null
      ? (model.upstreamMap?.[String(cids[0])] ?? model.displayName)
      : model.displayName
    return { ...model, channelIds: cids, upstreamName, price: price ?? model.price ?? null, channels }
  }

  // ---------------- 渠道驱动同步 ----------------

  /**
   * 渠道模型清单 → 目录同步（渠道 create/update 后调用，幂等；v5 多渠道共享）：
   *  - 模型名（displayName）全局唯一，一个模型可被多个渠道共同提供（channel_ids 数组）
   *  - 渠道清单中已移除的模型：从该模型 channel_ids 解除本渠道；无渠道关联才删除条目
   *  - 清单中新增的模型名：建条目（默认人民币计价并写回 new-api），或并入已有条目
   *  - 已存在的条目：校准 upstream_map，并检查引擎计价；仅缺价时补默认价
   * @returns 新增/解除/删除/跳过统计
   */
  async syncFromChannel(
    channelId: number,
    models: string[],
    mapping: Record<string, string>,
    operatorId: number,
    auditSource: 'user' | 'system' = 'user',
    channelName?: string,
  ): Promise<ModelSyncResult> {
    const channelLabel = channelName?.trim() || '未记录名称的渠道'
    let created = 0
    let removed = 0
    let skipped = 0
    let updated = 0
    const failures: ModelSyncFailure[] = []
    const publication = channelPublication(models, mapping)
    const names = publication.names

    // 1) 先新增/合并；计价失败时保留旧目录，供下次对账重试
    for (const name of names) {
      const upstream = publication.resolve(name)
      const hit = await this.modelRepo.findOneBy({ displayName: name })
      let price: Record<string, any>
      try {
        price = await this.initializePricing(name, !hit)
      }
      catch (error: any) {
        failures.push({ model: name, message: error.message || '模型计价同步失败' })
        continue
      }
      if (!hit) {
        // 新模型：建条目 + 默认人民币计价写回 new-api
        const createdModel = await this.modelRepo.save(this.modelRepo.create({
          displayName: name,
          channelIds: [channelId],
          upstreamMap: { [String(channelId)]: upstream },
          status: 'enabled',
          price,
          createdBy: operatorId,
        }))
        await this.gatewayAudit.record({
          operatorId: auditSource === 'system' ? 0 : operatorId,
          source: auditSource,
          category: 'model',
          action: 'create',
          targetType: 'model',
          targetId: createdModel.id,
          targetName: name,
          summary: `渠道「${channelLabel}」新增模型 ${name}`,
          afterData: this.modelAuditData(createdModel, channelId, channelName),
        })
        created++
      }
      else {
        // 已存在：保留引擎有效计价，缺价时补齐，并刷新过期的平台快照。
        const cids = Array.isArray(hit.channelIds) ? [...hit.channelIds] : []
        const prev = hit.upstreamMap?.[String(channelId)]
        const changed = !cids.includes(channelId) || prev !== upstream
          || !isEqual({ ...hit.price, synced_at: undefined }, { ...price, synced_at: undefined })
        if (changed) {
          const beforeData = this.modelAuditData(hit, channelId, channelName)
          if (!cids.includes(channelId))
            cids.push(channelId)
          const upstreamMap = { ...(hit.upstreamMap ?? {}), [String(channelId)]: upstream }
          await this.modelRepo.save({ id: hit.id, channelIds: cids, upstreamMap, price })
          await this.gatewayAudit.record({
            operatorId: auditSource === 'system' ? 0 : operatorId,
            source: auditSource,
            category: 'model',
            action: 'update',
            targetType: 'model',
            targetId: hit.id,
            targetName: name,
            summary: `同步模型 ${name} 的渠道关联、上游映射或计价`,
            beforeData,
            afterData: this.modelAuditData({ ...hit, channelIds: cids, upstreamMap, price }, channelId, channelName),
          })
          updated++
        }
        else {
          skipped++
        }
      }
    }

    // A partial rename must not delete the old catalog/grants until its
    // replacements have real pricing. Retry every published name next time.
    if (failures.length)
      return { created, removed, skipped, updated, failures }

    // 2) 解除本渠道不再提供的模型（从 channel_ids 移除；无关联渠道则删条目）
    const existing = await this.modelRepo
      .createQueryBuilder('m')
      .where('m.channel_ids @> :cid::jsonb', { cid: JSON.stringify([channelId]) })
      .getMany()
    for (const m of existing) {
      if (!names.includes(m.displayName)) {
        const beforeData = this.modelAuditData(m, channelId, channelName)
        const rest = (m.channelIds ?? []).filter(c => c !== channelId)
        if (rest.length === 0) {
          const revokedGrants = await this.removeModelAndRevokeGrants(m.id)
          // 模型删除使授权失效，持 Key 用户也必须立即入队，不能等每小时兜底。
          await this.convergeService.enqueueAllActive()
          await this.gatewayAudit.record({
            operatorId: auditSource === 'system' ? 0 : operatorId,
            source: auditSource,
            category: 'model',
            action: 'delete',
            targetType: 'model',
            targetId: m.id,
            targetName: m.displayName,
            summary: `渠道「${channelLabel}」移除模型 ${m.displayName}`,
            beforeData,
            afterData: { revokedGrants },
          })
          removed++
        }
        else {
          m.channelIds = rest
          if (m.upstreamMap)
            delete m.upstreamMap[String(channelId)]
          await this.modelRepo.save(m)
          await this.gatewayAudit.record({
            operatorId: auditSource === 'system' ? 0 : operatorId,
            source: auditSource,
            category: 'model',
            action: 'update',
            targetType: 'model',
            targetId: m.id,
            targetName: m.displayName,
            summary: `模型 ${m.displayName} 移除渠道「${channelLabel}」`,
            beforeData,
            afterData: this.modelAuditData(m, channelId, channelName),
          })
          updated++
        }
      }
    }

    if (created || removed || skipped || updated)
      this.logger.log(`channel ${channelId} models synced: created=${created} removed=${removed} updated=${updated} skipped=${skipped}`)
    return { created, removed, skipped, updated }
  }

  /**
   * 渠道删除时解除该渠道与所有模型的关联（v5）：
   * 仅从各模型 channel_ids/upstream_map 移除该渠道；无任何渠道关联的模型条目一并删除。
   * @returns 删除的模型条目数
   */
  async unbindChannel(channelId: number, operatorId = 0, channelName?: string): Promise<number> {
    const channelLabel = channelName?.trim() || '已删除的渠道'
    const bound = await this.modelRepo
      .createQueryBuilder('m')
      .where('m.channel_ids @> :cid::jsonb', { cid: JSON.stringify([channelId]) })
      .getMany()
    let deleted = 0
    for (const m of bound) {
      const beforeData = this.modelAuditData(m, channelId, channelName)
      const rest = (m.channelIds ?? []).filter(c => c !== channelId)
      if (rest.length === 0) {
        const revokedGrants = await this.removeModelAndRevokeGrants(m.id)
        await this.convergeService.enqueueAllActive()
        await this.gatewayAudit.record({
          operatorId,
          category: 'model',
          action: 'delete',
          targetType: 'model',
          targetId: m.id,
          targetName: m.displayName,
          summary: `删除渠道「${channelLabel}」后移除模型 ${m.displayName}`,
          beforeData,
          afterData: { revokedGrants },
        })
        deleted++
      }
      else {
        m.channelIds = rest
        if (m.upstreamMap)
          delete m.upstreamMap[String(channelId)]
        await this.modelRepo.save(m)
        await this.gatewayAudit.record({
          operatorId,
          category: 'model',
          action: 'update',
          targetType: 'model',
          targetId: m.id,
          targetName: m.displayName,
          summary: `删除渠道「${channelLabel}」后更新模型 ${m.displayName} 的关联`,
          beforeData,
          afterData: this.modelAuditData(m, channelId, channelName),
        })
      }
    }
    if (bound.length)
      this.logger.log(`unbind channel ${channelId}: models touched=${bound.length} deleted=${deleted}`)
    return deleted
  }

  /** 删除最后一个渠道提供的模型时，同步撤销用户/角色授权；保留台账历史。 */
  private async removeModelAndRevokeGrants(modelId: number): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const revoked = await manager.update(GwModelGrantEntity, {
        modelId,
        status: 'active',
      }, { status: 'revoked' })
      await manager.delete(GwModelEntity, modelId)
      return revoked.affected ?? 0
    })
  }

  // ---------------- 计价更新 ----------------

  /** 计价更新（目录唯一管理动作，人民币元/百万 tokens） */
  async updatePrice(id: number, dto: { input_yuan: number, output_yuan?: number, expected_version?: string }, operatorId: number) {
    const model = await this.modelRepo.findOneBy({ id })
    if (isEmpty(model))
      throw new BusinessException(ErrorEnum.REQUESTED_RESOURCE_NOT_FOUND)
    const price = await this.writePricing(model.displayName, dto)
    const saved = await this.modelRepo.save(this.modelRepo.create({ ...model, price }))
    await this.gatewayAudit.record({
      operatorId,
      category: 'model',
      action: 'update',
      targetType: 'model',
      targetId: id,
      targetName: model.displayName,
      summary: `修改模型 ${model.displayName} 的计价`,
      beforeData: { price: model.price },
      afterData: { price: saved.price },
    })
    this.logger.log(`model ${model.displayName} pricing updated: ${JSON.stringify(price)}`)

    await this.operationLogService.create({
      operatorId,
      module: 'model',
      action: 'update',
      targetType: 'model',
      targetId: String(id),
      targetName: model.displayName,
      summary: `修改模型 ${model.displayName} 的计价`,
      detail: { input_yuan: dto.input_yuan, output_yuan: dto.output_yuan },
    })

    return { id, price }
  }

  private modelAuditData(model: Partial<GwModelEntity>, channelId?: number, channelName?: string) {
    return {
      displayName: model.displayName,
      channelIds: [...(model.channelIds ?? [])],
      ...(channelId && channelName ? { channelNames: { [channelId]: channelName } } : {}),
      upstreamMap: { ...(model.upstreamMap ?? {}) },
      status: model.status,
      price: model.price ? { ...model.price } : model.price,
    }
  }
}

/** 金额四舍五入（展示精度） */
function round(v: number, digits = 4): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
