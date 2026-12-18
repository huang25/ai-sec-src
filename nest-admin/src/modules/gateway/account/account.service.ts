import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'

import { EntityManager, In, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ConfigKeyPaths, IGatewayConfig } from '~/config'

import { ErrorEnum } from '~/constants/error-code.constant'

import { UserEntity } from '~/modules/user/user.entity'

import { GatewayAuditService } from '../audit/gateway-audit.service'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwModelGrantEntity } from '../entities/gw-model-grant.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { NewapiEndpoint, NewapiUserStatus } from '../gateway.constant'
import { GwCredentialService } from '../lib/gw-credential.service'
import { NewapiClientService } from '../lib/newapi-client.service'
import { formatQuotaYuan } from '../quota/quota-display'

/** 对账任务每轮自动重试建户的上限（防 new-api 故障时雪崩重试） */
const RECONCILE_RETRY_BUDGET = 10

/**
 * 模型账户服务（详设决策 1 / Q1 Q2 / I1~I3 进程内实现）
 *
 * 平台用户创建时同步建 new-api 模型账户（plat-{id}）并一次性发放固定初始额度；
 * 建户/恢复全部自动（事件联动 + 对账任务），无任何人工同步入口；
 * 停用/启用联动账户与其全部 Key；对账任务兜底（F10/F11）。
 * new-api = 网关引擎：账户 CRUD 全部走管理 API（含 proof 自动化），平台只存映射台账。
 */
@Injectable()
export class GwAccountService {
  private readonly logger = new Logger(GwAccountService.name)

  constructor(
    private readonly newapiClient: NewapiClientService,
    private readonly credential: GwCredentialService,
    private readonly configService: ConfigService<ConfigKeyPaths>,
    private readonly gatewayAudit: GatewayAuditService,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepo: Repository<GwAccountEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(GwModelGrantEntity)
    private readonly grantRepo: Repository<GwModelGrantEntity>,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
  ) {}

  /** 按平台用户查映射 */
  async findByUserId(userId: number): Promise<GwAccountEntity | null> {
    return await this.accountRepo.findOneBy({ userId })
  }

  /**
   * Q1/Q2 同步建户（幂等 + 漂移自愈，随平台用户创建/注册事件自动触发）：
   *  - 已有 initialized 映射且 new-api 侧账户真实存在 → 直接返回（重试不重复建户、不重复发额度）
   *  - 映射漂移（new-api 侧被外部删除，F10）→ 重建账户 + 重发初始额度 + 更新映射
   *  - new-api 侧已存在同名账户（上次建户后事务中断，F11）→ 仅补映射，不重复发放额度
   *  - 否则 → 调管理 API 建户 + 发放初始额度 + 写映射（status=initialized）
   */
  async ensureAccount(user: { id: number, username?: string, nickname?: string }, manager?: EntityManager): Promise<GwAccountEntity> {
    const existing = await this.findByUserId(user.id)
    if (existing?.initStatus === 'initialized' && existing.newapiUserId) {
      // 实时校验存在性（防 F10 漂移：外部删户后台账仍 initialized）。
      // 注意：详情接口对已删用户返回 success=false 会被客户端判为异常，
      // 这里用搜索接口做判定（不存在时空结果不抛错，语义明确）。
      try {
        const check = await this.newapiClient.get<any>(NewapiEndpoint.userSearch, { keyword: existing.newapiUsername })
        const found = (check?.items ?? (Array.isArray(check) ? check : [])).find(
          (u: any) => u.username === existing.newapiUsername,
        )
        if (found?.id)
          return existing
        this.logger.warn(`account ${existing.newapiUsername} missing on new-api (F10), rebuilding`)
      }
      catch (e: any) {
        // 搜索失败（网络抖动）时保守返回现有映射，由 reconcile 兜底
        this.logger.warn(`verify ${existing.newapiUsername} failed: ${e.message}, keep mapping`)
        return existing
      }
    }

    const username = this.credential.newapiUsernameOf(user.id)

    // F11：孤户补映射（外部/上次中断造成的已存在账户）
    const search = await this.newapiClient.get<any>(NewapiEndpoint.userSearch, { keyword: username })
    const hit = (search?.items ?? (Array.isArray(search) ? search : [])).find(
      (u: any) => u.username === username,
    )

    let newapiUserId: number
    if (hit?.id) {
      newapiUserId = Number(hit.id)
      this.logger.log(`account ${username} already exists (id=${newapiUserId}), adopt it`)
    }
    else {
      // 建户：plat-* 均普通用户（role=1），无需 proof（源码确认）
      const password = this.credential.passwordOf(user.id)
      await this.newapiClient.post(NewapiEndpoint.userCreate, {
        username,
        password,
        display_name: (user.nickname || user.username || '').slice(0, 30),
        role: 1,
      })
      // 创建响应不带 id：建户后按用户名检索取 id
      const confirm = await this.newapiClient.get<any>(NewapiEndpoint.userSearch, { keyword: username })
      const row = (confirm?.items ?? (Array.isArray(confirm) ? confirm : [])).find(
        (u: any) => u.username === username,
      )
      if (!row?.id)
        throw new BusinessException(ErrorEnum.GW_ACCOUNT_INIT_FAILED)
      newapiUserId = Number(row.id)
      // 真正新建（含 F10 重建）→ 一次性发放初始额度；F11 采纳已有账户不重复发放
      await this.grantInitialQuota(newapiUserId, username, user.id)
    }

    const payload = {
      userId: user.id,
      newapiUserId,
      newapiUsername: username,
      username: user.username,
      displayName: user.nickname,
      groupName: 'default',
      initStatus: 'initialized' as const,
      initAt: new Date(),
      initError: null,
      naStatus: NewapiUserStatus.ENABLED,
    }

    if (existing) {
      return await (manager ?? this.accountRepo.manager).save(GwAccountEntity, { ...existing, ...payload })
    }
    return await (manager ?? this.accountRepo.manager).save(GwAccountEntity, payload)
  }

  /** 建户失败落台账（pending→failed，供对账任务自动重试与告警） */
  async markFailed(userId: number, error: string): Promise<void> {
    const existing = await this.findByUserId(userId)
    if (!existing) {
      await this.accountRepo.save(this.accountRepo.create({
        userId,
        newapiUserId: 0, // 占位，unique 冲突风险由 user_id 唯一性兜底
        newapiUsername: this.credential.newapiUsernameOf(userId),
        initStatus: 'failed',
        initError: error,
      }))
      return
    }
    await this.accountRepo.update(existing.id, { initStatus: 'failed', initError: error })
  }

  /**
   * 新建账户一次性发放初始额度（NEWAPI_USER_INITIAL_QUOTA，默认 500000 = 1 元，人民币计价）。
   * add_quota 免 proof（源码确认），new-api 自动记 type=1 调整流水；
   * 发放失败不阻断建户（账户已建好，仅缺额度，可经管理端额度调整补发）。
   */
  private async grantInitialQuota(newapiUserId: number, username: string, userId: number): Promise<void> {
    const initialQuota = this.configService.get<IGatewayConfig>('gateway')!.userInitialQuota
    if (!initialQuota || initialQuota <= 0)
      return
    try {
      await this.newapiClient.post(NewapiEndpoint.userManage, {
        id: newapiUserId,
        action: 'add_quota',
        mode: 'add',
        value: initialQuota,
      })
      await this.gatewayAudit.record({
        operatorId: 0,
        source: 'system',
        category: 'quota',
        action: 'init',
        targetType: 'account',
        targetId: userId,
        targetName: username,
        targetUserId: userId,
        summary: `账户初始化时发放初始额度 ${formatQuotaYuan(initialQuota)}`,
        afterData: { mode: 'add', value: initialQuota },
      })
      this.logger.log(`initial quota ${initialQuota} granted to ${username} (#${newapiUserId})`)
    }
    catch (e: any) {
      this.logger.error(`grant initial quota to ${username} (#${newapiUserId}) failed: ${e.message}`)
    }
  }

  /** I3 联动：平台用户停用/启用 → 同步 new-api 账户状态（proof 自动化） */
  async setUserEnabled(userId: number, enabled: boolean): Promise<void> {
    const account = await this.findByUserId(userId)
    if (!account || account.initStatus !== 'initialized' || !account.newapiUserId)
      return
    const target = enabled ? NewapiUserStatus.ENABLED : NewapiUserStatus.DISABLED
    if (account.naStatus === target)
      return
    await this.newapiClient.manageUser(account.newapiUserId, enabled ? 'enable' : 'disable')
    await this.accountRepo.update(account.id, { naStatus: target })
    // 注：new-api 账户禁用后其名下全部 token 随即失效（new-api 侧用户级拦截），
    // Key 级台账状态同步（disableAllForUser）属 P6 范围，待接入。
  }

  /** 平台用户删除 → 删 new-api 账户（proof 自动化；失败仅记日志，不阻断主流程） */
  async onUserDeleted(userId: number): Promise<void> {
    const account = await this.findByUserId(userId)
    if (!account || !account.newapiUserId) {
      // 无 new-api 账户（建户中竞态/从未初始化）：清理可能存在的台账脏行
      if (account)
        await this.accountRepo.delete(account.id).catch(() => {})
      return
    }
    try {
      await this.newapiClient.deleteUserWithProof(account.newapiUserId)
    }
    catch (e: any) {
      // new-api 侧已不存在（record not found 等）→ 直接清台账；其余失败保留台账由对账兜底
      const alreadyGone = /not found|不存在/i.test(String(e.message ?? ''))
      if (!alreadyGone) {
        this.logger.error(`delete newapi account ${account.newapiUsername}(#${account.newapiUserId}) failed: ${e.message}`)
        return
      }
      this.logger.warn(`newapi account ${account.newapiUsername} already gone, drop mapping`)
    }
    await this.accountRepo.delete(account.id)
  }

  /** Q2/I2 账户状态+余额信息（转调 new-api） */
  async getAccountDetail(userId: number) {
    const account = await this.findByUserId(userId)
    if (!account)
      throw new BusinessException(ErrorEnum.GW_ACCOUNT_NOT_INIT)
    let remote: any = null
    try {
      remote = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))
    }
    catch {
      // F1 降级：仅返回台账快照
    }
    return {
      user_id: account.userId,
      newapi_user_id: account.newapiUserId,
      newapi_username: account.newapiUsername,
      init_status: account.initStatus,
      init_error: account.initError,
      group: account.groupName,
      status: remote?.status ?? account.naStatus,
      quota: remote?.quota ?? null,
      used_quota: remote?.used_quota ?? null,
      request_count: remote?.request_count ?? null,
    }
  }

  /** 管理列表（Q3 列表口径，拼平台用户名） */
  async list(dto: { page?: number, pageSize?: number, keyword?: string, init_status?: string }) {
    const qb = this.accountRepo.createQueryBuilder('a')
      .orderBy('a.id', 'DESC')
      .where('a.newapi_user_id > 0')
    if (dto.keyword) {
      qb.andWhere('(a.username ILIKE :kw OR a.display_name ILIKE :kw OR a.newapi_username ILIKE :kw)', { kw: `%${dto.keyword}%` })
    }
    if (dto.init_status)
      qb.andWhere('a.init_status = :st', { st: dto.init_status })
    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    const [items, total] = await qb.skip((page - 1) * pageSize).take(pageSize).getManyAndCount()
    return { items, total, page, page_size: pageSize }
  }

  /** 员工工作台分页数据，账户余额仅对已初始化账户读取 new-api 快照。 */
  async employeeList(dto: { page?: number, pageSize?: number, keyword?: string, status?: string }) {
    const page = dto.page ?? 1
    const pageSize = Math.min(dto.pageSize ?? 10, 100)
    const qb = this.userRepo.createQueryBuilder('u')
      .leftJoinAndSelect('u.dept', 'dept')
      .leftJoinAndSelect('u.roles', 'role')
      .orderBy('u.id', 'DESC')
    if (dto.status === 'enabled')
      qb.andWhere('u.status = 1')
    else if (dto.status === 'disabled')
      qb.andWhere('u.status = 0')
    if (dto.keyword) {
      qb.andWhere('(u.username ILIKE :kw OR u.nickname ILIKE :kw OR u.email ILIKE :kw OR dept.name ILIKE :kw)', {
        kw: `%${dto.keyword}%`,
      })
    }
    const [users, total] = await qb.skip((page - 1) * pageSize).take(pageSize).getManyAndCount()
    const userIds = users.map(u => u.id)
    const roleIds = [...new Set(users.flatMap(u => (u.roles ?? []).map(r => r.id)))]
    const grants = userIds.length || roleIds.length
      ? await this.grantRepo.createQueryBuilder('g')
          .where('g.status = :active', { active: 'active' })
          .andWhere('(g.expiresAt IS NULL OR g.expiresAt > :now)', { now: new Date() })
          .andWhere('(g.subjectType = :userType AND g.subjectId IN (:...userIds) OR g.subjectType = :roleType AND g.subjectId IN (:...roleIds))', {
            userType: 'USER',
            roleType: 'ROLE',
            userIds: userIds.length ? userIds : [-1],
            roleIds: roleIds.length ? roleIds : [-1],
          })
          .getMany()
      : []
    const modelIds = [...new Set(grants.map(g => g.modelId))]
    const models = modelIds.length ? await this.modelRepo.findBy({ id: In(modelIds) }) : []
    const modelMap = new Map(models.map(model => [model.id, model]))
    const accountRows = userIds.length ? await this.accountRepo.findBy({ userId: In(userIds) }) : []
    const accountMap = new Map(accountRows.map(a => [a.userId, a]))
    const grantsByUser = new Map<number, Set<string>>()
    for (const user of users) {
      const allowedRoles = new Set((user.roles ?? []).map(r => r.id))
      const names = new Set<string>()
      for (const grant of grants) {
        if ((grant.subjectType === 'USER' && grant.subjectId === user.id)
          || (grant.subjectType === 'ROLE' && allowedRoles.has(grant.subjectId))) {
          const model = modelMap.get(grant.modelId)
          if (model?.status === 'enabled')
            names.add(model.displayName)
        }
      }
      grantsByUser.set(user.id, names)
    }
    const rows = await Promise.all(users.map(async (user) => {
      const account = accountMap.get(user.id)
      let quota = 0
      let usedQuota = 0
      if (account?.initStatus === 'initialized' && account.newapiUserId) {
        try {
          const remote = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))
          quota = Number(remote?.quota ?? 0)
          usedQuota = Number(remote?.used_quota ?? 0)
        }
        catch { /* Keep the account row visible when new-api is temporarily unavailable. */ }
      }
      return {
        id: user.id,
        name: user.nickname || user.username,
        username: user.username,
        email: user.email ?? '',
        department: (user.dept as any)?.name ?? '',
        enabled: user.status !== 0,
        account_status: account?.initStatus ?? 'pending',
        account_error: account?.initError ?? null,
        models: [...(grantsByUser.get(user.id) ?? [])],
        quota,
        used_quota: usedQuota,
      }
    }))
    return { items: rows, total, page, page_size: pageSize }
  }

  /**
   * account-reconcile 对账（详设 3.6，每小时）：所有恢复动作均自动，无人工入口
   * 0) 缺行用户：平台用户存在但台账无映射（建户事件丢失的历史用户）→ 直接补建
   * 1) 孤儿台账：平台用户已不存在的映射 → 直接删（建户/删户事件竞态残留）
   * 2) F10 映射漂移（new-api 侧被外部删除）→ 重建账户（ensureAccount 幂等，含初始额度）
   * 3) pending/failed 台账：new-api 已有同名账户 → F11 补映射；无 → 自动重试建户（每轮限量防雪崩）
   * 返回处理统计（监控指标落点 gw_account_pending_init 用）
   */
  async reconcile(): Promise<{ missing: number, adopted: number, orphans: number, rebuilt: number, built: number, retried: number, checked: number }> {
    let missing = 0
    let adopted = 0
    let orphans = 0
    let rebuilt = 0
    let built = 0
    let retried = 0
    let retryBudget = RECONCILE_RETRY_BUDGET
    const checked = await this.accountRepo.count({ where: { initStatus: 'initialized' } })

    // 孤儿台账：平台用户已不存在的映射直接删（双向对齐，如建户/删户事件竞态残留）
    const all = await this.accountRepo.find()
    const aliveUserIds = new Set(
      (await UserEntity.find({ select: { id: true } })).map(u => u.id),
    )
    for (const account of all) {
      if (!aliveUserIds.has(account.userId)) {
        await this.accountRepo.delete(account.id).catch(() => {})
        orphans++
      }
    }

    // 0) 缺行用户：平台用户存在但台账无映射（如建户事件丢失/历史用户）→ 直接补建
    //    ensureAccount 自持幂等：new-api 侧已有同名账户会被采纳（F11 同口径）
    const mappedUserIds = new Set((await this.accountRepo.find()).map(a => a.userId))
    for (const user of (await UserEntity.find())) {
      if (mappedUserIds.has(user.id))
        continue
      try {
        await this.ensureAccount({ id: user.id, username: user.username, nickname: user.nickname })
        built++
        this.logger.warn(`reconcile built missing-mapping account user=${user.id}(${user.username})`)
      }
      catch (e: any) {
        this.logger.warn(`reconcile build user ${user.id}(${user.username}) failed: ${e.message}`)
      }
    }

    // F10：映射漂移（new-api 侧被删）→ 直接重建（ensureAccount 自持漂移检测：重建账户+发初始额度）
    const accounts = await this.accountRepo.find({ where: { initStatus: 'initialized' } })
    for (const account of accounts) {
      if (!aliveUserIds.has(account.userId))
        continue
      try {
        const search = await this.newapiClient.get<any>(NewapiEndpoint.userSearch, { keyword: account.newapiUsername })
        const found = (search?.items ?? (Array.isArray(search) ? search : [])).find(
          (u: any) => u.username === account.newapiUsername,
        )
        if (!found?.id) {
          missing++
          const user = await UserEntity.findOneBy({ id: account.userId })
          if (!user)
            continue
          await this.ensureAccount({ id: user.id, username: user.username, nickname: user.nickname })
          rebuilt++
          this.logger.warn(`reconcile rebuilt missing account ${account.newapiUsername} (F10)`)
        }
      }
      catch (e: any) {
        // 网络/接口异常不判决漂移，下一轮再试
        this.logger.warn(`reconcile check ${account.newapiUsername} failed: ${e.message}`)
      }
    }

    // pending/failed：F11 孤户补映射；无账户的自动重试建户（每轮限量）
    const incompletes = await this.accountRepo.find({ where: [{ initStatus: 'pending' as any }, { initStatus: 'failed' as any }] })
    for (const account of incompletes) {
      if (!aliveUserIds.has(account.userId))
        continue
      try {
        const search = await this.newapiClient.get<any>(NewapiEndpoint.userSearch, { keyword: account.newapiUsername })
        const hit = (search?.items ?? (Array.isArray(search) ? search : [])).find(
          (u: any) => u.username === account.newapiUsername,
        )
        if (hit?.id) {
          await this.accountRepo.update(account.id, {
            newapiUserId: Number(hit.id),
            initStatus: 'initialized',
            initAt: new Date(),
            initError: null,
          })
          adopted++
        }
        else if (retryBudget > 0) {
          const user = await UserEntity.findOneBy({ id: account.userId })
          if (!user)
            continue
          await this.ensureAccount({ id: user.id, username: user.username, nickname: user.nickname })
          retried++
          retryBudget--
        }
      }
      catch (e: any) {
        this.logger.warn(`reconcile adopt/retry ${account.newapiUsername} failed: ${e.message}`)
      }
    }

    if (missing || orphans || rebuilt || built || retried)
      this.logger.log(`reconcile summary: rebuilt=${rebuilt} built=${built} retried=${retried} adopted=${adopted} orphans=${orphans}`)
    return { missing, adopted, orphans, rebuilt, built, retried, checked }
  }
}
