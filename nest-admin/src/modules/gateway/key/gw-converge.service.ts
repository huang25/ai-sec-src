import type { NewapiTokenRow } from '../lib/newapi-token-api.service'
import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import Redis from 'ioredis'

import { In, Repository } from 'typeorm'

import { InjectRedis } from '~/common/decorators/inject-redis.decorator'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwKeyEntity } from '../entities/gw-key.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { GwCredentialService } from '../lib/gw-credential.service'
import { NewapiTokenApiService } from '../lib/newapi-token-api.service'
import { DEFAULT_KEY_NAME, DEFAULT_KEY_TOKEN_NAME, fingerprintOf } from './key.constant'

/** 待收敛用户 zset（member=uid, score=入队时间）；M11 进度读此键 */
const CONVERGE_PENDING_KEY = 'gw:converge:pending'
/** 最近一轮收敛完成时间（ISO8601） */
const CONVERGE_LAST_RUN_KEY = 'gw:converge:last-run'
/** 单轮最多处理用户数（30s 一轮，防 new-api 故障时雪崩） */
const DRAIN_BATCH = 50
/** 单用户连续失败上限：超过后移出队列并告警（等周期全量兜底重试） */
const MAX_ATTEMPTS = 5

/** new-api tokens.status → gw_keys.status 映射 */
const TOKEN_STATUS_TO_KEY: Record<number, 'active' | 'disabled' | 'expired' | 'exhausted'> = {
  1: 'active',
  2: 'disabled',
  3: 'expired',
  4: 'exhausted',
}

/**
 * 授权收敛服务（详设决策 3 / M11）
 *
 * 授权变更（M7 replace / M8 revoke）后 30s 内重算该用户全部 Token 的
 * model_limits（扩权放宽、撤权收紧），幂等重算结果一致；
 * 有效集为空 → 禁用其 Key（收敛禁用标记，授权恢复后自动解禁）；
 * 周期全量兜底：每小时把所有持 Key 用户重新入队（对账 Redis 丢失/漏事件）。
 *
 * 有效授权集口径与 GrantService.effective 一致（独立实现避免循环依赖）。
 */
@Injectable()
export class GwConvergeService {
  private readonly logger = new Logger(GwConvergeService.name)
  /** 连续失败计数（内存态：进程重启即清零，由全量兜底重新覆盖，无需持久化） */
  private failedAttempts = new Map<number, number>()

  constructor(
    @InjectRedis() private readonly redis: Redis,
    private readonly credential: GwCredentialService,
    private readonly tokenApi: NewapiTokenApiService,
    @InjectRepository(GwKeyEntity)
    private readonly keyRepo: Repository<GwKeyEntity>,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepo: Repository<GwAccountEntity>,
  ) {}

  // ---------------- 入队 ----------------

  /** 按授权对象入队：USER 直授 / ROLE 解析其全部成员 */
  async enqueueBySubject(subjectType: 'USER' | 'ROLE', subjectId: number): Promise<number> {
    let userIds: number[] = []
    if (subjectType === 'USER') {
      userIds = [subjectId]
    }
    else {
      const rows = await this.keyRepo.manager.query(
        'select ur.user_id from sys_user_roles ur where ur.role_id = $1',
        [subjectId],
      )
      userIds = (rows ?? []).map((r: any) => Number(r.user_id))
    }
    if (!userIds.length)
      return 0
    return this.enqueue(userIds)
  }

  /** 批量入队（zset 天然去重，重复入队仅刷新 score） */
  async enqueue(userIds: number[]): Promise<number> {
    const uniq = [...new Set(userIds)].filter(Boolean)
    if (!uniq.length)
      return 0
    const now = Date.now()
    const args: string[] = []
    for (const uid of uniq) {
      args.push(String(now), String(uid))
      // 重新入队视为新一轮重试，清失败计数
      this.failedAttempts.delete(uid)
    }
    await this.redis.zadd(CONVERGE_PENDING_KEY, ...args)
    return uniq.length
  }

  /**
   * 全量兜底入队（对账任务调用）：持 Key 用户 ∪ 有授权记录的用户
   *
   * 注意：必须含"有授权但从未有 Key"的用户——存量补发默认 Key 依赖此路径
   * （convergeUser 内的 ensureDefaultKey 负责幂等补建）。
   */
  async enqueueAllActive(): Promise<number> {
    const keyHolders = await this.keyRepo
      .createQueryBuilder('k')
      .select('DISTINCT k.userId', 'uid')
      .getRawMany()

    const directGrants: any[] = await this.keyRepo.manager.query(
      'select distinct subject_id as uid from gw_model_grants where subject_type = \'USER\'',
    )
    const roleGrants: any[] = await this.keyRepo.manager.query(
      `select distinct ur.user_id as uid
         from gw_model_grants g
         join sys_user_roles ur on ur.role_id = g.subject_id
        where g.subject_type = 'ROLE'`,
    )

    const all = new Set<number>()
    for (const row of [...keyHolders, ...directGrants, ...roleGrants])
      all.add(Number(row.uid))
    return this.enqueue([...all])
  }

  // ---------------- 默认 Key 幂等补发 ----------------

  /**
   * 幂等补建默认 Key（建户事件 / 收敛任务调用）：
   * - 已有未撤销默认 Key → 跳过（返回 null，幂等）；
   * - 账户未初始化或有效授权为空 → 跳过（不算失败，授权到位后由收敛任务补发）；
   * - 白名单 = 全部有效授权（requestModelIds 置 null，授权变更随收敛重算）；
   * - 不限量/永不过期；额度收紧可由用户在编辑页自行下调。
   *
   * 注：与 KeyService 互相依赖会构成 DI 环（Key→Grant→Converge），故落在本服务。
   */
  async ensureDefaultKey(userId: number, effective?: string[]): Promise<{ id: number } | null> {
    // 按保留名判定而非 is_default 值：对「列被外部 synchronize 删后重建（标记全 false）」免疫，
    // 防止误判无默认Key而重复补发（台账唯一索引兜底之外的第二道防线）
    const existing = await this.keyRepo.findOne({
      where: { userId, name: DEFAULT_KEY_NAME, status: In(['active', 'disabled', 'expired', 'exhausted']) },
    })
    if (existing) {
      // 标记自愈：is_default 身份曾因列级联重建丢失时补回（仅置 true，绝不反向）
      if (!existing.isDefault) {
        await this.keyRepo.update(existing.id, { isDefault: true })
        this.logger.warn(`[默认Key] 自愈身份标记 key=${existing.id}（is_default 丢失，已按保留名修复）`)
      }
      return null
    }

    const account = await this.accountRepo.findOneBy({ userId })
    if (!account || account.initStatus !== 'initialized' || !account.newapiUserId)
      return null

    const names = effective ?? await this.effectiveDisplayNames(userId, account)
    if (!names.length)
      return null

    const cred = this.credential.credentialOf(userId)
    const { id: tokenId } = await this.tokenApi.create(cred, {
      name: DEFAULT_KEY_TOKEN_NAME,
      unlimitedQuota: true,
      expiredTime: -1,
      modelLimitsEnabled: true,
      modelLimits: names.join(','),
    })

    // 取明文算指纹（与自建 Key 同口径；取失败则删 token 抛错，靠收敛重试自愈）
    let plainKey: string
    try {
      plainKey = await this.tokenApi.fetchKey(cred, tokenId)
    }
    catch (e: any) {
      await this.tokenApi.remove(cred, tokenId).catch(() => {})
      throw e
    }

    try {
      const row = await this.keyRepo.save({
        userId,
        newapiUserId: account.newapiUserId,
        newapiTokenId: tokenId,
        name: DEFAULT_KEY_NAME,
        scene: 'user',
        isDefault: true,
        fingerprint: fingerprintOf(plainKey),
        status: 'active',
        unlimited: true,
        modelScope: names.join(','),
        createMeta: { requestModelIds: null, systemIssued: true },
      })
      this.logger.log(`[默认Key] 已下发 user=${userId} key=${row.id} scope=${names.length} 个模型`)
      return { id: row.id }
    }
    catch (e: any) {
      this.logger.error(`gw_keys insert default failed (user=${userId} token=${tokenId}): ${e.message}`)
      await this.tokenApi.remove(cred, tokenId).catch(() => {})
      throw e
    }
  }

  // ---------------- 执行 ----------------

  /** 单轮收敛：弹出待处理用户逐个重算（每用户互相隔离，失败重入队） */
  async drain(): Promise<{ users: number, keysChecked: number, keysUpdated: number, keysDisabled: number, failed: number }> {
    let users = 0
    let keysChecked = 0
    let keysUpdated = 0
    let keysDisabled = 0
    let failed = 0

    for (let i = 0; i < DRAIN_BATCH; i++) {
      const popped = await this.redis.zpopmin(CONVERGE_PENDING_KEY, 1)
      if (!popped || !popped.length)
        break
      const uid = Number(popped[0])
      if (!uid)
        continue
      users++
      try {
        const stat = await this.convergeUser(uid)
        keysChecked += stat.keysChecked
        keysUpdated += stat.keysUpdated
        keysDisabled += stat.keysDisabled
      }
      catch (e: any) {
        failed++
        const attempts = (this.failedAttempts.get(uid) ?? 0) + 1
        this.failedAttempts.set(uid, attempts)
        if (attempts >= MAX_ATTEMPTS) {
          this.logger.error(`converge user=${uid} failed ${attempts} times: ${e.message}, drop (full-pass will retry)`)
          this.failedAttempts.delete(uid)
        }
        else {
          // 失败重入队（score 置尾，30s 后下轮重试）
          await this.redis.zadd(CONVERGE_PENDING_KEY, String(Date.now()), String(uid))
        }
      }
    }

    await this.redis.set(CONVERGE_LAST_RUN_KEY, new Date().toISOString())
    return { users, keysChecked, keysUpdated, keysDisabled, failed }
  }

  /**
   * 单用户收敛（幂等）：
   * - 有效集 = (用户直授 ∪ 角色直授) ∩ 模型启用 ∩ 账户已初始化（口径同 M10）
   * - 首次有授权但无默认 Key（开户早于授权下发）→ 幂等补发（ensureDefaultKey）
   * - 默认 Key = 全部有效授权；自建 Key = 有效集 ∩ 建立时的选填范围
   * - scope 一致且无待解禁 → 不动；否则写回（扩权放宽/撤权收紧）
   * - 本 Key 的目标集为空 → 收敛禁用（convergedDisabled 标记，授权恢复后自动解禁）；
   *   已过期/耗尽的 token 只同步台账快照，不覆盖其语义
   */
  async convergeUser(userId: number): Promise<{ keysChecked: number, keysUpdated: number, keysDisabled: number }> {
    // 账户缺失（被删/未建）→ 无法操作 new-api，交由 key-status-sync 对账
    const account = await this.accountRepo.findOneBy({ userId })
    if (!account?.newapiUserId)
      return { keysChecked: 0, keysUpdated: 0, keysDisabled: 0 }

    const effective = await this.effectiveDisplayNames(userId, account)

    // 授权到位但尚无默认 Key（用户开户时还没授权）→ 幂等补发
    const ensured = effective.length ? await this.ensureDefaultKey(userId, effective) : null

    const keys = await this.keyRepo.find({
      where: { userId, status: In(['active', 'disabled', 'expired', 'exhausted']) },
    })
    const userKeys = keys.filter(k => k.scene !== 'internal' && k.newapiTokenId)
    if (!userKeys.length)
      return { keysChecked: 0, keysUpdated: ensured ? 1 : 0, keysDisabled: 0 }

    const cred = this.credential.credentialOf(userId)

    // 默认 Key 往往最早创建，可能落到后续页；不能把第一页之外的 token 判为已删除。
    const tokenRows = new Map<number, NewapiTokenRow>()
    for (let page = 1; ; page++) {
      const rows = await this.tokenApi.list(cred, page, 100)
      for (const token of rows)
        tokenRows.set(Number(token.id), token)
      if (rows.length < 100 || userKeys.every(key => tokenRows.has(Number(key.newapiTokenId))))
        break
      if (page >= 100)
        throw new Error('收敛读取密钥列表超过分页上限，取消本轮更新')
    }

    let keysUpdated = ensured ? 1 : 0
    let keysDisabled = 0

    for (const key of userKeys) {
      const token = tokenRows.get(Number(key.newapiTokenId))
      // token 已在 new-api 侧消失（外部删除）→ 台账同步收敛为 revoked
      if (!token) {
        const patch: Partial<GwKeyEntity> = {
          status: 'revoked',
          revokedAt: new Date(),
          createMeta: { ...(key.createMeta ?? {}), revokeReason: 'converge: token missing on new-api' },
        }
        await this.keyRepo.update(key.id, patch)
        keysUpdated++
        keysDisabled++
        continue
      }

      const tokenStatus = Number(token.status)
      const mapped = TOKEN_STATUS_TO_KEY[tokenStatus] ?? 'active'

      // 默认 Key 始终跟随全部有效授权；修复存量默认 Key 残留的固定模型 ID。
      const isDefault = key.isDefault || (key.scene === 'user' && key.name === DEFAULT_KEY_NAME)
      const repairDefault = isDefault && (!key.isDefault || key.createMeta?.requestModelIds != null)
      const meta: Record<string, any> = isDefault
        ? { ...(key.createMeta ?? {}), requestModelIds: null, systemIssued: true }
        : { ...(key.createMeta ?? {}) }
      const identityPatch = isDefault ? { isDefault: true } : {}
      let target = effective
      const requested = meta.requestModelIds as number[] | undefined
      if (requested?.length) {
        const requestedNames = await this.displayNamesOf(requested)
        target = effective.filter(n => requestedNames.includes(n))
      }
      const targetStr = target.join(',')

      // ---- 有效集为空：收敛禁用 ----
      if (!target.length) {
        if (tokenStatus === 1) {
          // 本 Key 的有效范围为空即停用，包括自建 Key 仅绑定的模型被删除。
          await this.tokenApi.setStatus(cred, Number(key.newapiTokenId), false)
          const patch: Partial<GwKeyEntity> = {
            status: 'disabled',
            modelScope: '',
            ...identityPatch,
            createMeta: { ...meta, convergedDisabled: true },
          }
          await this.keyRepo.update(key.id, patch)
          keysUpdated++
        }
        else if (key.status !== mapped || key.modelScope !== '' || repairDefault) {
          // 已禁用/过期/耗尽 → 仅同步台账快照（不覆盖语义、不打收敛标记：
          // 该 key 保持既有不可用原因，避免授权恢复时误自动解禁）
          await this.keyRepo.update(key.id, { ...identityPatch, status: mapped, modelScope: '', createMeta: meta })
          keysUpdated++
        }
        keysDisabled++
        continue
      }

      // ---- 有效集非空：写回 scope（不动用户手动禁用的 Key） ----
      const wasConvergeDisabled = !!key.createMeta?.convergedDisabled
      // 仅恢复收敛禁用且仍在有效期/额度内的 token，停用期间也可能到期或耗尽。
      const unexpired = Number(token.expired_time) <= 0 || Number(token.expired_time) > Date.now() / 1000
      const hasQuota = token.unlimited_quota || Number(token.remain_quota) > 0
      const canEnable = wasConvergeDisabled && tokenStatus === 2 && unexpired && hasQuota
      const needsScope = !token.model_limits_enabled || token.model_limits !== targetStr

      if (needsScope || canEnable) {
        await this.tokenApi.update(cred, {
          id: Number(key.newapiTokenId),
          modelLimitsEnabled: true,
          modelLimits: targetStr,
          ...(canEnable ? { status: 1 } : {}),
        })
        const patch: Partial<GwKeyEntity> = {
          status: canEnable ? 'active' : mapped,
          modelScope: targetStr,
          ...identityPatch,
          createMeta: { ...meta, convergedDisabled: wasConvergeDisabled && tokenStatus === 2 && !canEnable },
        }
        await this.keyRepo.update(key.id, patch)
        keysUpdated++
        this.logger.log(
          `converge key=${key.id} user=${userId} scope=${targetStr.slice(0, 80)}${targetStr.length > 80 ? '…' : ''}${canEnable ? ' (re-enabled)' : ''}`,
        )
      }
      else if (key.status !== mapped || key.modelScope !== targetStr || repairDefault) {
        // 仅台账漂移（token 已正确）→ 只修快照
        await this.keyRepo.update(key.id, { ...identityPatch, status: mapped, modelScope: targetStr, createMeta: meta })
        keysUpdated++
      }
    }

    return { keysChecked: userKeys.length, keysUpdated, keysDisabled }
  }

  /** M11 收敛进度 */
  async status() {
    const [pending, lastRunAt] = await Promise.all([
      this.redis.zcard(CONVERGE_PENDING_KEY),
      this.redis.get(CONVERGE_LAST_RUN_KEY),
    ])
    return {
      pending,
      failedTracked: this.failedAttempts.size,
      lastRunAt,
      note: '授权变更事件入队，30s 内收敛写回 Token model_limits；每小时全量兜底对账',
    }
  }

  // ---------------- 内部 ----------------

  /**
   * 用户有效授权集（对外模型名）：口径同 GrantService.effective——
   * (用户直授 ∪ 角色直授) ∩ 模型启用 ∩ 账户已初始化。
   */
  private async effectiveDisplayNames(userId: number, account: GwAccountEntity): Promise<string[]> {
    if (account.initStatus !== 'initialized')
      return []
    const rows = await this.keyRepo.manager.query(
      `select m.display_name
         from gw_models m
        where m.status = 'enabled'
          and m.id in (
            select g.model_id from gw_model_grants g
             where g.status = 'active'
               and (g.expires_at is null or g.expires_at > now())
               and (
                 (g.subject_type = 'USER' and g.subject_id = $1)
                 or (g.subject_type = 'ROLE' and g.subject_id in (
                       select ur.role_id from sys_user_roles ur where ur.user_id = $1
                     ))
               )
          )`,
      [userId],
    )
    return (rows ?? []).map((r: any) => String(r.display_name))
  }

  private async displayNamesOf(modelIds: number[]): Promise<string[]> {
    if (!modelIds.length)
      return []
    const models = await this.modelRepo.find({
      where: { id: In(modelIds) },
      select: { displayName: true },
    })
    return models.map(m => m.displayName)
  }
}
