import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'
import { Not, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ConfigKeyPaths, IGatewayConfig } from '~/config'
import { ErrorEnum } from '~/constants/error-code.constant'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'

import { GwAccountService } from '../account/account.service'
import { GatewayAuditService } from '../audit/gateway-audit.service'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwKeyEntity } from '../entities/gw-key.entity'
import { GrantService } from '../grant/grant.service'
import { GwCredentialService } from '../lib/gw-credential.service'
import { NewapiTokenApiService } from '../lib/newapi-token-api.service'
import { GwConvergeService } from './gw-converge.service'
import { DEFAULT_KEY_NAME, DEFAULT_KEY_TOKEN_NAME, fingerprintOf } from './key.constant'

/** gw_keys.status（与详设 3.4-4 一致） */
export type GwKeyStatus = 'active' | 'disabled' | 'expired' | 'exhausted' | 'revoked'

/** new-api tokens.status → gw_keys.status（状态对齐任务/管理侧用） */
export const TOKEN_STATUS_TO_KEY: Record<number, GwKeyStatus> = {
  1: 'active',
  2: 'disabled',
  3: 'expired',
  4: 'exhausted',
}

interface KeyUsage {
  used: number
  remain: number
  accessedAt: number
  status: number
}

/** 台账行出参（不暴露 createMeta 内部标记） */
function toKeyItem(r: GwKeyEntity, usage?: KeyUsage) {
  const now = Date.now()
  const liveStatus = r.status === 'revoked' ? r.status : TOKEN_STATUS_TO_KEY[usage?.status] ?? r.status
  // 台账 active 且已过 expiredAt → 展示期推导为 expired（不回写库，与 grant 台账推导同口径）
  const status = liveStatus === 'active' && r.expiredAt && new Date(r.expiredAt).getTime() <= now
    ? ('expired' as const)
    : liveStatus === 'active' && !r.unlimited && usage && usage.remain <= 0 ? 'exhausted' : liveStatus
  return {
    id: r.id,
    userId: r.userId,
    name: r.name,
    scene: r.scene,
    /** 平台下发的默认密钥：明文可查回（K10）、不可删除只能停用 */
    isDefault: !!r.isDefault || (r.scene === 'user' && r.name === DEFAULT_KEY_NAME),
    fingerprint: r.fingerprint,
    status,
    modelScope: r.modelScope,
    modelNames: (r.modelScope ?? '').split(',').filter(Boolean),
    rotatedFrom: r.rotatedFrom ?? null,
    replacedBy: r.createMeta?.replacedBy ?? null,
    allowIps: r.allowIps,
    unlimited: r.unlimited,
    quotaLimit: r.unlimited ? null : r.quotaLimit,
    expiredAt: r.expiredAt,
    revokedAt: r.revokedAt,
    /** 收敛服务因授权清空而禁用（授权恢复后自动解禁） */
    convergedDisabled: !!r.createMeta?.convergedDisabled,
    createdAt: r.createdAt,
  }
}

/**
 * 模型 API Key 服务（K1~K4 + K8/K10 个人与管理侧，详设 3.4-4 / 决策 3、6）
 *
 * 纯管理 API 实现：token 一律以归属模型账户代登录（plat-{id}）经 new-api
 * `/api/token/*` 增删改，平台侧仅落 gw_keys 台账；明文只在创建响应一次性回显，
 * 台账只存指纹，日志与列表均不落明文（PRD 8.1）。默认密钥例外：K10 可随时查回。
 *
 * 写序（跨库无单事务，gw-key.entity 决策注释）：
 *   创建 = 先 new-api token、后 gw_keys（台账失败 → 删除 token 补偿）；
 *   撤销 = 先 new-api 删除、后台账置 revoked（new-api 侧已不存在时容错继续）。
 *
 * 模型白名单（决策 3）：(用户直授 ∪ 角色直授) ∩ (模型启用 ∩ 账户已初始化) ∩ 选填范围；
 * token 的 model_limits_enabled 恒为 true —— 空白名单不允许创建（否则等于绕过授权全模型放行）；
 * 授权变更后的白名单重算由 GwConvergeService 异步收敛（30s 内生效）。
 *
 * 默认密钥规则（用户需求 2026-10-27）：
 *   建户/授权到位自动下发、明文可随时查回（K10）、不可删除只能停用、
 *   白名单始终跟随全部有效授权（requestModelIds 恒 null）；额度管理员可上调/下调。
 */
@Injectable()
export class GwKeyService {
  private readonly logger = new Logger(GwKeyService.name)
  /** 默认密钥明文短缓存：避免每个模型请求都回源 new-api（60s 内复用） */
  private readonly plainCache = new Map<number, { key: string, expiresAt: number }>()

  constructor(
    private readonly tokenApi: NewapiTokenApiService,
    private readonly credential: GwCredentialService,
    private readonly accountService: GwAccountService,
    private readonly grantService: GrantService,
    private readonly configService: ConfigService<ConfigKeyPaths>,
    private readonly operationLogService: OperationLogService,
    private readonly gatewayAudit: GatewayAuditService,
        @InjectRepository(GwKeyEntity)
        private readonly keyRepo: Repository<GwKeyEntity>,
        @InjectRepository(GwAccountEntity)
        private readonly accountRepo: Repository<GwAccountEntity>,
        private readonly convergeService: GwConvergeService,
  ) {}

  /** 每用户未撤销密钥上限（详设 K 系列；超限报 GW_KEY_LIMIT_EXCEEDED） */
  private get maxKeysPerUser(): number {
    return this.configService.get<IGatewayConfig>('gateway')!.keyMaxPerUser
  }

  /** 客户端接入地址（创建响应展示）：未配置时走平台网关反向代理路径。 */
  private get clientBaseUrl(): string {
    const gw = this.configService.get<IGatewayConfig>('gateway')!
    if (gw.gatewayPublicBaseUrl)
      return gw.gatewayPublicBaseUrl.replace(/\/$/, '')
    return '/gateway/v1'
  }

  accessInfo() {
    return { base_url: this.clientBaseUrl }
  }

  private validateRestrictions(dto: { name?: string, expires_at?: string | null, allow_ips?: string }) {
    if (dto.name !== undefined && !dto.name.trim())
      throw new BadRequestException('请填写用途名称')
    if (dto.expires_at && (!Number.isFinite(Date.parse(dto.expires_at)) || Date.parse(dto.expires_at) <= Date.now()))
      throw new BadRequestException('到期时间必须晚于当前时间')
    for (const rule of (dto.allow_ips ?? '').split(/[\n,]+/).map(value => value.trim()).filter(Boolean)) {
      const [address, prefix, extra] = rule.split('/')
      const version = isIP(address)
      if (!version || extra !== undefined || (prefix !== undefined
        && (!/^\d+$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)))) {
        throw new BadRequestException(`无效的 IP 或 CIDR：${rule}`)
      }
    }
  }

  // ---------------- 个人侧 ----------------

  /** 拉取用户全部 new-api token 的实时用量（used/remain），按 newapi_token_id 索引；失败返回空 map 不阻断列表 */
  private async tokenUsageOf(userId: number): Promise<Map<number, KeyUsage>> {
    const map = new Map<number, KeyUsage>()
    try {
      const cred = this.credential.credentialOf(userId)
      for (let page = 1; page <= 100; page++) {
        const rows = await this.tokenApi.list(cred, page, 100)
        for (const t of rows) {
          map.set(Number(t.id), {
            used: Number(t.used_quota ?? 0),
            remain: Number(t.remain_quota ?? 0),
            accessedAt: Number(t.accessed_time ?? 0),
            status: Number(t.status),
          })
        }
        if (rows.length < 100)
          break
      }
    }
    catch (e: any) {
      this.logger.warn(`token usage fetch failed for user ${userId}: ${e.message}`)
    }
    return map
  }

  /** K2 我的密钥列表（台账 + 过期推导；含已撤销；实时拼装 new-api 侧用量/剩余） */
  async listSelf(userId: number) {
    const rows = await this.keyRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    })
    const usage = await this.tokenUsageOf(userId)
    const items = rows.filter(r => r.scene === 'user').map((r) => {
      const u = usage.get(r.newapiTokenId)
      return {
        ...toKeyItem(r, u),
        /** 累计消耗（new-api tokens.used_quota，实时） */
        usedQuota: u ? u.used : null,
        /** 剩余额度（仅限量 Key 返回；不限量时 remain 无意义不返回） */
        remainQuota: u && !r.unlimited ? u.remain : null,
        lastUsedAt: u?.accessedAt ? new Date(u.accessedAt * 1000).toISOString() : null,
      }
    })
    return { items, total: items.length }
  }

  /**
   * K1 创建密钥：new-api 建 token → 一次性取明文 → 落台账 → 明文随响应返回（仅此一次）
   */
  async create(userId: number, dto: {
    name: string
    expires_at?: string
    model_ids?: number[]
    allow_ips?: string
    unlimited?: boolean
    quota_limit?: number
  }) {
    return this.createKey(userId, dto)
  }

  private async createKey(
    userId: number,
    dto: {
      name: string
      expires_at?: string
      model_ids?: number[]
      allow_ips?: string
      unlimited?: boolean
      quota_limit?: number
    },
    replacingKeyId?: number,
  ) {
    this.validateRestrictions(dto)
    dto = { ...dto, name: dto.name.trim() }
    // 0) 保留名（默认密钥由平台自动下发，不给自建占用）
    if (dto.name === DEFAULT_KEY_NAME || dto.name === DEFAULT_KEY_TOKEN_NAME)
      throw new BadRequestException(`「${DEFAULT_KEY_NAME}」为系统保留名称，请换一个名称`)

    // 1) 账户初始化校验（未初始化 = 无计费主体，不可签发）
    const account = await this.requireAccount(userId)

    // 2) 数量与名称校验（撤销即软删，计数只看未撤销；部分索引同口径）
    const aliveRows = await this.keyRepo.find({ where: { userId } })
    const alive = aliveRows.filter(r => r.scene === 'user' && r.status !== 'revoked')
    if (alive.length >= this.maxKeysPerUser && !replacingKeyId)
      throw new BusinessException(ErrorEnum.GW_KEY_LIMIT_EXCEEDED)
    if (alive.some(r => r.name === dto.name && r.id !== replacingKeyId))
      throw new BusinessException(ErrorEnum.GW_KEY_NAME_CONFLICT)
    if (replacingKeyId && alive.some(r => r.id === replacingKeyId && r.name === dto.name))
      throw new BadRequestException('换发后的密钥名称需要与原密钥不同')

    const unlimited = dto.unlimited ?? true
    if (!unlimited && dto.quota_limit == null)
      throw new BadRequestException('限额密钥必须填写额度上限')

    // 3) 模型白名单：有效授权集 ∩ 选填范围（越权直接拒绝，不做静默剔除）
    const scope = await this.resolveScope(userId, dto.model_ids)
    if (!scope.names.length)
      throw new BusinessException(ErrorEnum.GW_NO_MODEL_GRANT)

    const cred = this.credential.credentialOf(userId)
    const expiredTime = dto.expires_at
      ? Math.floor(new Date(dto.expires_at).getTime() / 1000)
      : -1

    // 4) new-api 建 token（model_limits_enabled 恒 true：防空白名单绕过授权）
    const { id: tokenId } = await this.tokenApi.create(cred, {
      name: dto.name,
      unlimitedQuota: unlimited,
      remainQuota: unlimited ? 0 : dto.quota_limit,
      expiredTime,
      modelLimitsEnabled: true,
      modelLimits: scope.names.join(','),
      allowIps: dto.allow_ips ?? '',
    })

    // 5) 一次性取明文（失败即删除刚建的 token，不留孤儿）
    let plainKey: string
    try {
      plainKey = await this.tokenApi.fetchKey(cred, tokenId)
    }
    catch (e: any) {
      await this.tokenApi.remove(cred, tokenId).catch(() => {})
      throw e
    }
    const fingerprint = fingerprintOf(plainKey)

    // 6) 落台账（失败补偿：删除 token，保证两侧一致）
    let row: GwKeyEntity
    try {
      row = await this.keyRepo.save(this.keyRepo.create({
        userId,
        newapiUserId: account.newapiUserId,
        newapiTokenId: tokenId,
        name: dto.name,
        scene: 'user',
        fingerprint,
        status: 'active',
        unlimited,
        quotaLimit: unlimited ? null : dto.quota_limit,
        expiredAt: dto.expires_at ? new Date(dto.expires_at) : null,
        allowIps: dto.allow_ips ?? null,
        modelScope: scope.names.join(','),
        rotatedFrom: replacingKeyId ?? null,
        createMeta: {
          source: 'self-service',
          // 选填意图存 id：模型改名后收敛重算仍正确（决策：白名单参数用模型目录 id）
          requestModelIds: dto.model_ids?.length ? dto.model_ids : null,
          ...(replacingKeyId ? { rotatedFrom: replacingKeyId } : null),
        },
      }))
    }
    catch (e: any) {
      await this.tokenApi.remove(cred, tokenId).catch(() => {})
      this.logger.error(`save gw_keys failed for user ${userId} token#${tokenId}: ${e.message}`)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_API_ERROR)
    }

    this.logger.log(`key#${row.id} (token#${tokenId}) created for user ${userId}, scope=${scope.names.length} models`)
    if (!replacingKeyId)
      await this.audit(userId, 'create', row, { models: scope.names })
    // 明文仅此一次返回，任何日志不落明文（PRD 8.1）
    return {
      id: row.id,
      name: row.name,
      key: plainKey,
      models: scope.names,
      expired_at: dto.expires_at ?? null,
      /** OpenAI 兼容接入地址（GATEWAY_PUBLIC_BASE_URL 原样；未配则管理地址 + /v1） */
      base_url: this.clientBaseUrl,
    }
  }

  /** 手动立即同步默认 Key；不接收模型 ID，范围由员工/角色授权决定。 */
  async syncDefaultModels(operatorId: number, id: number, admin = false) {
    const row = admin ? await this.requireKey(id) : await this.findOwned(operatorId, id)
    if (row.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    if (!row.isDefault && !(row.scene === 'user' && row.name === DEFAULT_KEY_NAME))
      throw new BadRequestException('仅默认密钥支持同步全部授权模型，自建密钥请编辑模型限制')
    const beforeData = this.keyAuditData(row)
    await this.convergeService.convergeUser(row.userId)
    const updated = await this.requireKey(id)
    await this.audit(operatorId, 'update', updated, { reason: 'sync-default-models' }, {
      beforeData,
      afterData: this.keyAuditData(updated),
    })
    return toKeyItem(updated)
  }

  /** 编辑本人 Key 限制；默认密钥保留名称，模型范围始终跟随全部有效授权。 */
  async update(userId: number, id: number, dto: {
    name?: string
    expires_at?: string | null
    model_ids?: number[]
    allow_ips?: string
    unlimited?: boolean
    quota_limit?: number
  }) {
    this.validateRestrictions(dto)
    const row = await this.findOwned(userId, id)
    const beforeData = this.keyAuditData(row)
    if (row.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    const isDefault = row.isDefault || (row.scene === 'user' && row.name === DEFAULT_KEY_NAME)
    if (isDefault && dto.name !== undefined && dto.name.trim() !== DEFAULT_KEY_NAME)
      throw new BadRequestException('默认密钥名称由系统维护，不能修改')
    if (isDefault && dto.model_ids !== undefined)
      throw new BadRequestException('默认密钥自动跟随全部有效授权，请在员工模型与额度中调整模型')

    const name = dto.name?.trim() ?? row.name
    if (!isDefault && (name === DEFAULT_KEY_NAME || name === DEFAULT_KEY_TOKEN_NAME))
      throw new BadRequestException(`「${DEFAULT_KEY_NAME}」为系统保留名称，请换一个名称`)
    if (name !== row.name) {
      const duplicate = await this.keyRepo.findOneBy({ userId, name, status: Not('revoked') })
      if (duplicate && duplicate.id !== row.id && duplicate.status !== 'revoked')
        throw new BusinessException(ErrorEnum.GW_KEY_NAME_CONFLICT)
    }

    const scope = isDefault
      ? await this.resolveScope(userId)
      : dto.model_ids !== undefined
        ? await this.resolveScope(userId, dto.model_ids)
        : { names: (row.modelScope ?? '').split(',').filter(Boolean) }
    if (!scope.names.length && !isDefault)
      throw new BusinessException(ErrorEnum.GW_NO_MODEL_GRANT)

    const quotaChanged = dto.unlimited !== undefined || dto.quota_limit !== undefined
    const unlimited = dto.unlimited ?? row.unlimited
    const quotaLimit = unlimited ? undefined : dto.quota_limit ?? row.quotaLimit
    if (!unlimited && quotaLimit == null)
      throw new BadRequestException('限额密钥必须填写额度上限')

    const cred = this.credential.credentialOf(userId)
    const token = await this.tokenApi.get(cred, row.newapiTokenId)
    if (!token)
      throw new ConflictException('上游密钥不存在，请刷新列表')
    const remainQuota = unlimited ? 0 : Math.max(0, Number(quotaLimit) - Number(token.used_quota ?? 0))
    const expiresAt = dto.expires_at !== undefined ? dto.expires_at : row.expiredAt?.toISOString()
    const usable = (!expiresAt || Date.parse(expiresAt) > Date.now()) && (unlimited || remainQuota > 0)
    const nextStatus = !scope.names.length ? 2 : (Number(token.status) === 3 || Number(token.status) === 4) && usable ? 1 : undefined
    await this.tokenApi.update(cred, {
      id: row.newapiTokenId,
      name: isDefault ? DEFAULT_KEY_TOKEN_NAME : name,
      ...(dto.expires_at !== undefined
        ? { expiredTime: dto.expires_at ? Math.floor(new Date(dto.expires_at).getTime() / 1000) : -1 }
        : null),
      ...(isDefault || dto.model_ids !== undefined
        ? { modelLimitsEnabled: true, modelLimits: scope.names.join(',') }
        : null),
      ...(dto.allow_ips !== undefined ? { allowIps: dto.allow_ips.trim() } : null),
      ...(quotaChanged ? { unlimitedQuota: unlimited, remainQuota } : null),
      ...(nextStatus ? { status: nextStatus } : null),
    })

    const patch: Partial<GwKeyEntity> = {
      name,
      ...(nextStatus ? { status: nextStatus === 1 ? 'active' as const : 'disabled' as const } : null),
      ...(dto.expires_at !== undefined ? { expiredAt: dto.expires_at ? new Date(dto.expires_at) : null } : null),
      ...(isDefault || dto.model_ids !== undefined ? { modelScope: scope.names.join(',') } : null),
      ...(dto.allow_ips !== undefined ? { allowIps: dto.allow_ips.trim() } : null),
      ...(quotaChanged ? { unlimited, quotaLimit: unlimited ? null : quotaLimit } : null),
      ...(dto.model_ids !== undefined
        ? { createMeta: { ...(row.createMeta ?? {}), requestModelIds: dto.model_ids } }
        : null),
      ...(isDefault
        ? {
            isDefault: true,
            createMeta: {
              ...(row.createMeta ?? {}),
              requestModelIds: null,
              systemIssued: true,
              convergedDisabled: !scope.names.length && Number(token.status) === 1
                ? true
                : row.createMeta?.convergedDisabled ?? false,
            },
          }
        : null),
    }
    await this.keyRepo.update(row.id, patch)
    const updatedKey = this.keyRepo.merge(row, patch)
    await this.audit(userId, 'update', updatedKey, {
      name,
      modelIds: dto.model_ids,
      allowIpsChanged: dto.allow_ips !== undefined,
      expiresAt: dto.expires_at,
      quotaChanged,
    }, { beforeData, afterData: this.keyAuditData(updatedKey) })
    return { id: row.id, name }
  }

  /** 换发时先创建新 token，再撤销旧 token；撤销失败会补偿删除新 token。 */
  async rotate(userId: number, id: number, dto: {
    name: string
    expires_at?: string
    model_ids?: number[]
    allow_ips?: string
    unlimited?: boolean
    quota_limit?: number
  }) {
    const oldKey = await this.findOwned(userId, id)
    if (oldKey.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    if (oldKey.isDefault || (oldKey.scene === 'user' && oldKey.name === DEFAULT_KEY_NAME))
      return this.rotateDefaultKey(userId, oldKey, dto)
    if (dto.name.trim() === oldKey.name)
      throw new BadRequestException('换发后的密钥名称需要与原密钥不同')

    const beforeData = this.keyAuditData(oldKey)
    const created = await this.createKey(userId, dto, oldKey.id)
    const newKey = await this.requireKey(created.id)
    try {
      await this.applyRevoke(oldKey, userId, false)
    }
    catch (error) {
      try {
        await this.applyRevoke(newKey, userId, false)
      }
      catch (compensationError: any) {
        this.logger.error(`rotation compensation failed for key#${newKey.id}: ${compensationError.message}`)
      }
      throw error
    }
    await this.keyRepo.update(oldKey.id, {
      createMeta: { ...(oldKey.createMeta ?? {}), replacedBy: newKey.id } as any,
    })
    await this.audit(userId, 'rotate', oldKey, { replacementId: newKey.id, replacementName: newKey.name }, {
      beforeData,
      afterData: this.keyAuditData(newKey),
    })
    return { ...created, rotated_from: oldKey.id }
  }

  /** 默认 Key 换发保留系统身份及自动授权策略，旧记录与调用历史继续保留。 */
  private async rotateDefaultKey(userId: number, oldKey: GwKeyEntity, dto: {
    name: string
    expires_at?: string
    model_ids?: number[]
    allow_ips?: string
    unlimited?: boolean
    quota_limit?: number
  }) {
    if (dto.name.trim() !== DEFAULT_KEY_NAME)
      throw new BadRequestException('默认密钥名称由系统维护，不能修改')
    if (dto.model_ids !== undefined)
      throw new BadRequestException('默认密钥自动跟随全部有效授权，请勿指定固定模型范围')

    const beforeData = this.keyAuditData(oldKey)
    // 临时名避免默认名称唯一索引冲突；完成前旧默认 Key 继续有效。
    const created = await this.createKey(userId, {
      ...dto,
      name: `default-rotation-${randomUUID()}`,
      model_ids: undefined,
    }, oldKey.id)
    const replacement = await this.requireKey(created.id)
    const cred = this.credential.credentialOf(userId)
    try {
      await this.keyRepo.manager.transaction(async (manager) => {
        const current = await manager.findOne(GwKeyEntity, {
          where: { id: oldKey.id, userId },
          lock: { mode: 'pessimistic_write' },
        })
        if (!current || current.status === 'revoked' || current.newapiTokenId !== oldKey.newapiTokenId)
          throw new ConflictException('该密钥已被换发或撤销，请刷新列表')
        await this.tokenApi.update(cred, { id: replacement.newapiTokenId, name: DEFAULT_KEY_TOKEN_NAME })
        const revokePatch: Partial<GwKeyEntity> = {
          status: 'revoked',
          revokedAt: new Date(),
          revokedBy: userId,
          createMeta: { ...(current.createMeta ?? {}), replacedBy: replacement.id },
        }
        const promotePatch: Partial<GwKeyEntity> = {
          name: DEFAULT_KEY_NAME,
          isDefault: true,
          createMeta: { ...(replacement.createMeta ?? {}), requestModelIds: null, systemIssued: true },
        }
        await manager.update(GwKeyEntity, current.id, revokePatch)
        await manager.update(GwKeyEntity, replacement.id, promotePatch)
        try {
          await this.tokenApi.remove(cred, current.newapiTokenId)
        }
        catch (error: any) {
          if (!/not found|不存在|已删除/i.test(String(error.message ?? '')))
            throw error
        }
      })
    }
    catch (error) {
      // 上游撤销失败时事务回滚，旧 Key 保持默认身份，删除新 Token 补偿。
      await this.applyRevoke(replacement, userId, false).catch((compensationError: any) => {
        this.logger.error(`default rotation compensation failed for key#${replacement.id}: ${compensationError.message}`)
      })
      throw error
    }
    this.plainCache.delete(oldKey.id)
    const updated = await this.requireKey(replacement.id)
    await this.audit(userId, 'rotate', oldKey, { replacementId: updated.id, replacementName: updated.name }, {
      beforeData,
      afterData: this.keyAuditData(updated),
    })
    return { ...created, name: DEFAULT_KEY_NAME, rotated_from: oldKey.id }
  }

  /**
   * PI 工作流使用的模型密钥：固定取平台下发的「默认密钥」。
   * - 不再按需创建 `工作流` Key，密钥归属、额度与白名单统一由默认密钥承担；
   * - 默认密钥尚未下发（账户/授权未初始化）或不可用时明确报错，不静默补建；
   * - 白名单与额度由收敛任务维护，模型授权仍由 PiModelPolicyService 每次重新校验。
   */
  async workflowKeyFor(userId: number): Promise<{ id: number, key: string }> {
    // 与收敛任务同口径按保留名查找：is_default 标记曾因列级联重建丢失
    const row = await this.keyRepo.findOne({
      where: { userId, name: DEFAULT_KEY_NAME, scene: 'user', status: Not('revoked') },
      order: { id: 'DESC' },
    })
    if (!row)
      throw new ConflictException(`默认密钥尚未下发，请完成模型账户初始化后重试`)
    if (row.status !== 'active')
      throw new ConflictException(`密钥「${DEFAULT_KEY_NAME}」当前状态为 ${row.status}，请稍后重试或联系管理员`)
    return { id: row.id, key: await this.plainOf(row) }
  }

  /** 读取 Key 明文（短缓存，仅供工作流模型请求使用） */
  private async plainOf(row: GwKeyEntity): Promise<string> {
    const cached = this.plainCache.get(row.id)
    if (cached && cached.expiresAt > Date.now())
      return cached.key
    const plain = await this.tokenApi.fetchKey(this.credential.credentialOf(row.userId), row.newapiTokenId)
    this.plainCache.set(row.id, { key: plain, expiresAt: Date.now() + 60_000 })
    return plain
  }

  /** K3 启用/停用（仅本人；revoked 不可再变更） */
  async setStatus(userId: number, id: number, enabled: boolean) {
    const row = await this.findOwned(userId, id)
    const cred = this.credential.credentialOf(userId)
    await this.applySetStatus(row, cred, enabled, userId)
    return { id: row.id, status: enabled ? 'active' : 'disabled' }
  }

  /** K4 撤销（软删台账保留调用关联；new-api 侧硬删 token 使其立即失效） */
  async revoke(userId: number, id: number, operatorId: number) {
    const row = await this.findOwned(userId, id)
    return this.applyRevoke(row, operatorId)
  }

  /**
   * K10 查回明文：平台台账不落明文，实时从 new-api POST /api/token/{id}/key 取回，可重复。
   * 默认密钥与自建密钥均可查回（口径：两类密钥展示/操作一致，唯一差异是默认密钥不可撤销）。
   */
  async fetchPlain(uid: number, id: number) {
    const row = await this.findOwned(uid, id)
    if (row.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    if (!row.isDefault && !(row.scene === 'user' && row.name === DEFAULT_KEY_NAME))
      throw new ConflictException('自建密钥仅在创建或换发成功时展示完整值，请使用已保存的密钥')
    const cred = this.credential.credentialOf(row.userId)
    const plainKey = await this.tokenApi.fetchKey(cred, row.newapiTokenId)
    return { id: row.id, name: row.name, key: plainKey, base_url: this.clientBaseUrl }
  }

  // ---------------- 管理侧（key:manage） ----------------

  /** K10 管理侧查回任意用户密钥明文（审计/排查；同 fetchPlain 语义，跨用户） */
  async adminFetchPlain(id: number) {
    const row = await this.keyRepo.findOneBy({ id })
    if (!row || row.scene !== 'user')
      throw new BusinessException(ErrorEnum.GW_KEY_NOT_FOUND)
    if (row.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    if (!row.isDefault && !(row.scene === 'user' && row.name === DEFAULT_KEY_NAME))
      throw new ConflictException('自建密钥仅在创建或换发成功时展示完整值')
    const cred = this.credential.credentialOf(row.userId)
    const plainKey = await this.tokenApi.fetchKey(cred, row.newapiTokenId)
    return { id: row.id, name: row.name, key: plainKey, base_url: this.clientBaseUrl }
  }

  /** K8 管理审计列表（全部用户 Key，拼归属用户名） */
  async adminList(dto: { user_id?: number, status?: string, keyword?: string }) {
    const qb = this.keyRepo.createQueryBuilder('k')
    if (dto.user_id)
      qb.andWhere('k.userId = :uid', { uid: dto.user_id })
    if (dto.status)
      qb.andWhere('k.status = :st', { st: dto.status })
    if (dto.keyword)
      qb.andWhere('k.name ILIKE :kw', { kw: `%${dto.keyword}%` })

    qb.andWhere('k.scene = :scene', { scene: 'user' })
    const rows = await qb.orderBy('k.id', 'DESC').getMany()
    const userIds = [...new Set(rows.map(r => r.userId))]
    const userMap = new Map<number, string>()
    if (userIds.length) {
      const users = await this.keyRepo.manager.query(
        'select id, coalesce(nickname, username) as display from sys_user where id = any($1)',
        [userIds],
      )
      for (const u of users ?? [])
        userMap.set(Number(u.id), u.display)
    }
    // 用量拼装：按用户并行拉取（tokenUsageOf 内部自吞错）；用户数过多时跳过防拖垮审计页
    const usageMaps = new Map<number, Map<number, KeyUsage>>()
    if (userIds.length && userIds.length <= 20) {
      const pairs = await Promise.all(
        userIds.map(uid => this.tokenUsageOf(uid).then(m => [uid, m] as const)),
      )
      for (const [uid, m] of pairs)
        usageMaps.set(uid, m)
    }
    return {
      items: rows.filter(r => r.scene === 'user').map((r) => {
        const u = usageMaps.get(r.userId)?.get(r.newapiTokenId)
        return {
          ...toKeyItem(r, u),
          username: userMap.get(r.userId) ?? `#${r.userId}`,
          usedQuota: u ? u.used : null,
          remainQuota: u && !r.unlimited ? u.remain : null,
          lastUsedAt: u?.accessedAt ? new Date(u.accessedAt * 1000).toISOString() : null,
        }
      }),
      total: rows.length,
    }
  }

  /** 管理侧跨用户启停（K8 扩展；操作留痕） */
  async adminSetStatus(operatorId: number, id: number, enabled: boolean) {
    const row = await this.requireKey(id)
    const cred = this.credential.credentialOf(row.userId)
    await this.applySetStatus(row, cred, enabled, operatorId)
    return { id: row.id, status: enabled ? 'active' : 'disabled' }
  }

  /** 管理侧跨用户撤销（K8 扩展；默认密钥同规则：不可删，只能停用） */
  async adminRevoke(operatorId: number, id: number) {
    const row = await this.requireKey(id)
    return this.applyRevoke(row, operatorId)
  }

  /**
   * 额度应用（个人/管理侧共用）：new-api token 更新 + 台账 patch + 审计留痕。
   * quota_limit 缺省 = 恢复不限量；额度耗尽（status 4）由调用期自然生效。
   */
  private async applyQuota(row: GwKeyEntity, quotaLimit: number | undefined, operatorId: number) {
    if (row.status === 'revoked')
      throw new ConflictException('该密钥已撤销')
    const beforeData = this.keyAuditData(row)
    const unlimited = quotaLimit == null
    const cred = this.credential.credentialOf(row.userId)
    const token = await this.tokenApi.get(cred, row.newapiTokenId)
    if (!token)
      throw new ConflictException('上游密钥不存在，请刷新列表')
    const remainQuota = unlimited ? 0 : Math.max(0, quotaLimit - Number(token.used_quota ?? 0))
    const reenable = Number(token.status) === 4 && (unlimited || remainQuota > 0)
      && (!row.expiredAt || row.expiredAt.getTime() > Date.now())
    await this.tokenApi.update(cred, {
      id: row.newapiTokenId,
      unlimitedQuota: unlimited,
      remainQuota,
      ...(reenable ? { status: 1 } : null),
    })
    const patch: Partial<GwKeyEntity> = {
      unlimited,
      ...(reenable ? { status: 'active' as const } : null),
      quotaLimit: unlimited ? null : quotaLimit,
    }
    await this.keyRepo.update(row.id, patch)
    this.logger.log(`key#${row.id} quota set by ${operatorId}: ${unlimited ? 'unlimited' : quotaLimit}`)
    const updatedKey = this.keyRepo.merge(row, patch)
    await this.audit(operatorId, 'set-quota', updatedKey, { quotaLimit: unlimited ? null : quotaLimit }, {
      beforeData,
      afterData: this.keyAuditData(updatedKey),
    })
    return {
      id: row.id,
      unlimited,
      quotaLimit: unlimited ? null : quotaLimit,
    }
  }

  /** 个人侧调额（本人任意未撤销密钥：默认/自建均可；不传 = 恢复不限量） */
  async setQuota(uid: number, id: number, quotaLimit?: number) {
    const row = await this.findOwned(uid, id)
    return this.applyQuota(row, quotaLimit, uid)
  }

  /** 管理侧跨用户调额（key:manage；任意未撤销密钥，含自建——口径与个人侧一致） */
  async adminSetQuota(operatorId: number, id: number, quotaLimit?: number) {
    const row = await this.requireKey(id)
    return this.applyQuota(row, quotaLimit, operatorId)
  }

  // ---------------- 状态对齐（key-status-sync 任务用；列表不做懒校正） ----------------

  /**
   * 单用户状态对齐：new-api tokens 实时状态回写台账快照；
   * 被撤销台账但 new-api 侧仍存在的 token → 重试删除（撤销补偿）；
   * 孤儿 token（无台账归属）→ 补台账收编（标记 orphan，防外部创建游离）。
   */
  async syncUser(userId: number): Promise<{ checked: number, updated: number, orphans: number }> {
    const keys = await this.keyRepo.find({ where: { userId } })
    const account = await this.accountRepo.findOneBy({ userId })
    if (!account?.newapiUserId)
      return { checked: 0, updated: 0, orphans: 0 }

    const cred = this.credential.credentialOf(userId)
    const tokens = await this.tokenApi.list(cred, 1, 100)
    const tokenMap = new Map(tokens.map(t => [Number(t.id), t]))
    // 台账引用过的 token id（含已撤销——孤儿判定必须排除，防撤销残留被重新收编）
    const referenced = new Set(keys.map(k => Number(k.newapiTokenId)))

    let updated = 0
    let orphans = 0

    for (const key of keys) {
      const token = tokenMap.get(Number(key.newapiTokenId))

      if (key.status === 'revoked') {
        if (token) {
          // 撤销台账但 token 仍存在（删除曾失败）→ 重试
          await this.tokenApi.remove(cred, Number(key.newapiTokenId)).catch(() => {})
          updated++
        }
        continue
      }

      if (!token) {
        // 台账未撤销但 token 丢失（外部删除）→ 台账收敛为 revoked
        const patch: Partial<GwKeyEntity> = {
          status: 'revoked',
          revokedAt: new Date(),
          createMeta: { ...(key.createMeta ?? {}), revokeReason: 'status-sync: token missing on new-api' },
        }
        await this.keyRepo.update(key.id, patch)
        updated++
        continue
      }

      // 快照对齐（注：额度字段（unlimited/quotaLimit）不参与回写——remain_quota 随调用
      // 动态递减，回写会把“设定上限”持续篡改成“当前剩余”；额度只由平台调额动作维护）
      const mapped = TOKEN_STATUS_TO_KEY[Number(token.status)] ?? 'active'
      const snapshot: Partial<GwKeyEntity> = {
        status: mapped,
        expiredAt: Number(token.expired_time) > 0 ? new Date(Number(token.expired_time) * 1000) : null,
        allowIps: token.allow_ips ?? '',
        modelScope: token.model_limits_enabled ? token.model_limits ?? '' : '',
      }
      const drifted = key.status !== snapshot.status
        || (snapshot.expiredAt?.getTime() ?? null) !== (key.expiredAt?.getTime() ?? null)
        || (snapshot.allowIps ?? '') !== (key.allowIps ?? '')
        || (snapshot.modelScope ?? '') !== (key.modelScope ?? '')
      if (drifted) {
        await this.keyRepo.update(key.id, snapshot)
        updated++
      }
    }

    // 孤儿收编：该账户下存在、但从未进台账的 token
    for (const token of tokens) {
      if (referenced.has(Number(token.id)))
        continue
      orphans++
      await this.keyRepo.save({
        userId,
        newapiUserId: account.newapiUserId,
        newapiTokenId: Number(token.id),
        name: token.name || `adopted-${token.id}`,
        scene: 'user',
        fingerprint: String(token.key ?? '').slice(0, 12) || 'external',
        status: TOKEN_STATUS_TO_KEY[Number(token.status)] ?? 'active',
        quotaLimit: token.unlimited_quota ? null : Number(token.remain_quota ?? 0),
        unlimited: !!token.unlimited_quota,
        expiredAt: Number(token.expired_time) > 0 ? new Date(Number(token.expired_time) * 1000) : null,
        allowIps: token.allow_ips ?? '',
        modelScope: token.model_limits_enabled ? token.model_limits ?? '' : '',
        createMeta: { orphan: true, adoptedAt: new Date().toISOString() },
      }).catch((e: any) => {
        this.logger.warn(`adopt orphan token ${token.id} for user=${userId} failed: ${e.message}`)
        orphans--
      })
    }

    return { checked: keys.length, updated, orphans }
  }

  /** 全量状态对齐（定时任务用：所有持 Key 用户逐个 sync） */
  async syncAll(): Promise<{ users: number, checked: number, updated: number, orphans: number }> {
    const rows = await this.keyRepo
      .createQueryBuilder('k')
      .select('DISTINCT k.userId', 'uid')
      .getRawMany()
    let checked = 0
    let updated = 0
    let orphans = 0
    for (const r of rows ?? []) {
      try {
        const stat = await this.syncUser(Number(r.uid))
        checked += stat.checked
        updated += stat.updated
        orphans += stat.orphans
      }
      catch (e: any) {
        this.logger.warn(`key-status-sync user=${r.uid} failed: ${e.message}`)
      }
    }
    return { users: rows.length, checked, updated, orphans }
  }

  // ---------------- 内部 ----------------

  private async requireAccount(userId: number): Promise<GwAccountEntity> {
    const account = await this.accountService.findByUserId(userId)
    if (!account || account.initStatus !== 'initialized' || !account.newapiUserId)
      throw new BusinessException(ErrorEnum.GW_ACCOUNT_NOT_INIT)
    return account
  }

  /** 归属校验：本人 + 场景 user（不存在/非本人统一报 5011，不泄露归属信息） */
  private async findOwned(userId: number, id: number): Promise<GwKeyEntity> {
    const row = await this.keyRepo.findOneBy({ id })
    if (!row || row.userId !== userId || row.scene !== 'user')
      throw new BusinessException(ErrorEnum.GW_KEY_NOT_FOUND)
    return row
  }

  private async requireKey(id: number): Promise<GwKeyEntity> {
    const row = await this.keyRepo.findOneBy({ id })
    if (!row)
      throw new BusinessException(ErrorEnum.GW_KEY_NOT_FOUND)
    return row
  }

  /**
   * 启停公共实现（个人侧与管理侧共用）：
   * 启用前校验未过期/未耗尽 + 有效授权非空（防绕过收敛禁用——授权清空时
   * 收敛服务会禁用默认密钥，直接启用等于绕过授权管控）。
   */
  private async applySetStatus(row: GwKeyEntity, cred: any, enabled: boolean, operatorId: number) {
    if (row.status === 'revoked')
      throw new BusinessException(ErrorEnum.GW_CONFLICT)
    const beforeData = this.keyAuditData(row)

    let activeScope: string | undefined
    const isDefault = row.isDefault || (row.scene === 'user' && row.name === DEFAULT_KEY_NAME)
    if (enabled) {
      const token = await this.tokenApi.get(cred, Number(row.newapiTokenId))
      if (!token)
        throw new ConflictException('上游密钥不存在，请刷新列表')
      const ts = Number(token.status)
      if (ts === 3 || (token.expired_time > 0 && token.expired_time <= Date.now() / 1000))
        throw new ConflictException('密钥已过期，无法启用')
      if (ts === 4 || (token.unlimited_quota === false && Number(token.remain_quota) <= 0))
        throw new ConflictException('密钥额度已耗尽，无法启用')
      if (row.expiredAt && new Date(row.expiredAt).getTime() <= Date.now())
        throw new ConflictException('密钥已过期，无法启用')

      // 授权已全部失效时禁止启用（启用即绕过收敛禁用）
      const scope = await this.resolveScope(
        row.userId,
        !isDefault && (row.createMeta?.requestModelIds as number[] | undefined)?.length ? row.createMeta.requestModelIds : undefined,
      )
      if (!scope.names.length)
        throw new BusinessException(ErrorEnum.GW_NO_MODEL_GRANT)
      activeScope = scope.names.join(',')
    }

    const tokenId = Number(row.newapiTokenId)
    if (activeScope !== undefined) {
      // 先同步授权范围，再通过 new-api 的 status_only 接口启用。
      await this.tokenApi.update(cred, { id: tokenId, modelLimitsEnabled: true, modelLimits: activeScope })
    }
    await this.tokenApi.setStatus(cred, tokenId, enabled)
    const patch: Partial<GwKeyEntity> = { status: enabled ? 'active' : 'disabled' }
    if (activeScope !== undefined)
      patch.modelScope = activeScope
    // 任何手动开关操作都接管启停意图，避免手动停用后因授权恢复而自动开启。
    patch.createMeta = { ...(row.createMeta ?? {}), convergedDisabled: false }
    if (isDefault) {
      patch.isDefault = true
      patch.createMeta.requestModelIds = null
    }
    await this.keyRepo.update(row.id, patch)
    const updatedKey = this.keyRepo.merge(row, patch)
    await this.audit(operatorId, enabled ? 'enable' : 'disable', updatedKey, {}, {
      beforeData,
      afterData: this.keyAuditData(updatedKey),
    })
  }

  /** 撤销公共实现（个人侧与管理侧共用）：默认密钥不可删，只能停用 */
  private async applyRevoke(row: GwKeyEntity, operatorId: number, recordAudit = true) {
    if (row.status === 'revoked')
      return { id: row.id, status: 'revoked' }
    // 平台下发默认密钥不可删除（保证有授权的用户始终有可用入口），只能停用
    if (row.isDefault || (row.scene === 'user' && row.name === DEFAULT_KEY_NAME))
      throw new ConflictException('默认密钥不可删除，只能停用')
    const beforeData = this.keyAuditData(row)

    const cred = this.credential.credentialOf(row.userId)
    try {
      await this.tokenApi.remove(cred, row.newapiTokenId)
    }
    catch (e: any) {
      // new-api 侧已不存在（外部清理）→ 容错继续清台账；其余失败原样抛出
      const alreadyGone = /not found|不存在|已删除/i.test(String(e.message ?? ''))
      if (!alreadyGone)
        throw e
      this.logger.warn(`token#${row.newapiTokenId} already gone on new-api, drop ledger row only`)
    }
    const patch: Partial<GwKeyEntity> = {
      status: 'revoked',
      revokedAt: new Date(),
      revokedBy: operatorId,
    }
    await this.keyRepo.update(row.id, patch)
    this.logger.log(`key#${row.id} revoked by user ${operatorId}`)
    if (recordAudit) {
      const updatedKey = this.keyRepo.merge(row, patch)
      await this.audit(operatorId, 'revoke', updatedKey, {}, {
        beforeData,
        afterData: this.keyAuditData(updatedKey),
      })
    }
    return { id: row.id, status: 'revoked' }
  }

  /**
   * 计算白名单：有效授权集（模型目录 id → 对外模型名）∩ 选填范围。
   * - 未选/空选 → 全部有效授权；
   * - 选填含未授权模型 → 明确报错（不静默剔除，避免"以为选上了其实没有"）。
   */
  private async resolveScope(userId: number, modelIds?: number[]): Promise<{ ids: number[], names: string[] }> {
    const eff = await this.grantService.effective(userId)
    const effectiveItems = (eff.items ?? []).filter(i => i.effective)
    if (!effectiveItems.length)
      return { ids: [], names: [] }

    if (!modelIds?.length)
      return { ids: effectiveItems.map(i => i.modelId), names: effectiveItems.map(i => i.displayName) }

    const valid = new Map(effectiveItems.map(i => [i.modelId, i.displayName]))
    const invalid = modelIds.filter(id => !valid.has(id))
    if (invalid.length)
      throw new BadRequestException(`以下模型不在你的有效授权范围内：${invalid.join(', ')}`)
    return { ids: modelIds, names: modelIds.map(id => valid.get(id)!) }
  }

  private keyAuditData(key: Partial<GwKeyEntity>) {
    return {
      id: key.id,
      name: key.name,
      fingerprint: key.fingerprint,
      status: key.status,
      isDefault: key.isDefault,
      unlimited: key.unlimited,
      quotaLimit: key.quotaLimit,
      expiredAt: key.expiredAt,
      allowIps: key.allowIps,
      modelScope: key.modelScope,
    }
  }

  /** Keep the existing operation log and append the dedicated gateway audit event. */
  private async audit(
    operatorId: number,
    action: string,
    key: GwKeyEntity,
    extra: Record<string, any> = {},
    snapshots: { beforeData?: Record<string, unknown>, afterData?: Record<string, unknown> } = {},
  ) {
    const actionLabel = ({ 'create': '创建', 'update': '修改', 'rotate': '换发', 'enable': '启用', 'disable': '停用', 'revoke': '撤销', 'set-quota': '调整额度' })[action] || '变更'
    await this.operationLogService.create({
      operatorId,
      targetUserId: key.userId,
      module: 'gw-key',
      action,
      targetType: 'key',
      targetId: String(key.id),
      targetName: key.name,
      summary: `${actionLabel}密钥「${key.name}」`,
      detail: extra,
    }).catch((e: any) => {
      this.logger.warn(`key audit log failed: ${e.message}`)
    })
    await this.gatewayAudit.record({
      operatorId,
      category: 'key',
      action: action === 'set-quota' ? 'quota' : action,
      targetType: 'key',
      targetId: key.id,
      targetName: key.name,
      targetUserId: key.userId,
      summary: `${actionLabel}密钥「${key.name}」`,
      reason: extra.reason === 'sync-default-models' ? '同步默认密钥的模型授权' : typeof extra.reason === 'string' ? extra.reason : null,
      beforeData: snapshots.beforeData ?? null,
      afterData: snapshots.afterData ?? this.keyAuditData(key),
    })
  }
}
