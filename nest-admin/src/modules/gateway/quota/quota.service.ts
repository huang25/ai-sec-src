import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { isNil } from 'lodash'
import { In, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { UserEntity } from '~/modules/user/user.entity'

import { GatewayAuditService } from '../audit/gateway-audit.service'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { NewapiEndpoint } from '../gateway.constant'
import { NewapiClientService } from '../lib/newapi-client.service'
import { formatQuotaYuan, quotaJournalContent, quotaModeLabels } from './quota-display'

/** new-api ManageUser 额度操作 mode 映射（详设决策 5） */
const QUOTA_MODE = {
  add: { action: 'add_quota', field: 'add' },
  subtract: { action: 'add_quota', field: 'subtract' },
  override: { action: 'add_quota', field: 'override' },
} as const

/**
 * 额度服务（详设决策 5 / Q3~Q6）
 *
 * 消耗/余额权威在 new-api（users.quota），平台零副本；
 * 调整 = POST /api/user/manage（add_quota，免 proof，源码确认），new-api 自动记 type=1 调整流水；
 * 调整幂等由控制器层 IdempotenceInterceptor 保证（详设 4.1 Idempotency-Key）。
 */
@Injectable()
export class GwQuotaService {
  private readonly logger = new Logger(GwQuotaService.name)

  constructor(
    private readonly newapiClient: NewapiClientService,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepo: Repository<GwAccountEntity>,
    private readonly operationLogService: OperationLogService,
    private readonly gatewayAudit: GatewayAuditService,
  ) {}

  /** 账户归属校验：返回 newapi_user_id */
  private async requireAccount(userId: number): Promise<GwAccountEntity> {
    const account = await this.accountRepo.findOneBy({ userId })
    if (!account || account.initStatus !== 'initialized' || !account.newapiUserId) {
      // 初始化缺失时自动补建（挂到 ensureAccount 的重试通道）
      throw new BusinessException(ErrorEnum.GW_ACCOUNT_NOT_INIT)
    }
    return account
  }

  /** Q3 用户余额/消耗/状态（转调） */
  async getUserQuota(userId: number) {
    const account = await this.requireAccount(userId)
    const remote = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))
    return {
      user_id: userId,
      newapi_user_id: account.newapiUserId,
      /** 前端「我的额度」卡片展示模型账户名（plat-{id}），未初始化不会走到这（requireAccount 抛错） */
      newapi_username: account.newapiUsername,
      init_status: account.initStatus,
      quota: remote?.quota ?? 0,
      used_quota: remote?.used_quota ?? 0,
      request_count: remote?.request_count ?? 0,
      status: remote?.status ?? 1,
      group: remote?.group ?? 'default',
    }
  }

  /** Q4 额度调整（add/subtract/override；reason 审计留痕；幂等键在控制器层） */
  async adjust(userId: number, mode: keyof typeof QUOTA_MODE, value: number, operatorId: number, reason?: string) {
    if (!Number.isFinite(value) || value < 0)
      throw new BusinessException(ErrorEnum.PARAMETER_CONFIG_KEY_EXISTS)
    const account = await this.requireAccount(userId)
    const conf = QUOTA_MODE[mode]

    // 决策 5：失败/超时回读确认，不做状态机仲裁——先取调整前余额（展示前后值）
    const before = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))

    // add_quota 免 proof（源码 adminUserManageActions 仅启停/升降）
    await this.newapiClient.post(NewapiEndpoint.userManage, {
      id: account.newapiUserId,
      action: conf.action,
      mode: conf.field,
      value,
    })

    let after: any = null
    try {
      after = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))
    }
    catch (error: any) {
      this.logger.warn(`quota adjust user=${userId} succeeded but balance readback failed: ${error.message}`)
    }
    this.logger.log(
      `quota adjust user=${userId}(${account.newapiUsername}) mode=${mode} value=${value} `
      + `by=${operatorId} quota ${before?.quota ?? '?'} -> ${after?.quota ?? '?'}`,
    )

    await this.gatewayAudit.record({
      operatorId,
      category: 'quota',
      action: 'adjust',
      targetType: 'account',
      targetId: userId,
      targetName: account.displayName || account.username || '未关联平台用户',
      targetUserId: userId,
      summary: `${account.displayName || account.username || '用户'}：${quotaModeLabels[mode]} ${formatQuotaYuan(value)}`,
      reason,
      beforeData: { quota: before?.quota ?? null },
      afterData: { quota: after?.quota ?? null, readBackFailed: !after, mode, value },
    })

    await this.operationLogService.create({
      operatorId,
      targetUserId: userId,
      targetUserName: account.username,
      module: 'quota',
      action: 'adjust',
      targetType: 'account',
      targetId: String(userId),
      targetName: account.displayName || account.username || '未关联平台用户',
      summary: `${account.displayName || account.username || '用户'}：${quotaModeLabels[mode]} ${formatQuotaYuan(value)}${reason ? `（${reason}）` : ''}`,
      detail: {
        mode,
        value,
        reason: reason ?? null,
        before: before?.quota ?? null,
        after: after?.quota ?? null,
      },
    })

    return {
      before: before?.quota ?? null,
      after: after?.quota ?? null,
      mode,
      value,
    }
  }

  async batchAdjust(userIds: number[], mode: keyof typeof QUOTA_MODE, value: number, operatorId: number, reason: string) {
    const results: { user_id: number, ok: boolean, before?: number | null, after?: number | null, error?: string }[] = []
    for (const userId of [...new Set(userIds)]) {
      try {
        const result = await this.adjust(userId, mode, value, operatorId, reason)
        results.push({ user_id: userId, ok: true, before: result.before, after: result.after })
      }
      catch (error: any) {
        results.push({ user_id: userId, ok: false, error: error?.message ?? '额度调整失败' })
      }
    }
    return { results, succeeded: results.filter(item => item.ok).length, failed: results.filter(item => !item.ok).length }
  }

  /** Q5 调整流水（转调 new-api type=1 日志，username=plat-{id} 过滤） */
  async journal(userId: number, dto: { page?: number, pageSize?: number, start?: string, end?: string }) {
    const account = await this.requireAccount(userId)
    const params: Record<string, any> = {
      p: dto.page ?? 1,
      page_size: Math.min(dto.pageSize ?? 10, 100),
      type: 1, // quota 管理日志
      username: account.newapiUsername,
    }
    if (dto.start)
      params.start_timestamp = Math.floor(new Date(dto.start).getTime() / 1000)
    if (dto.end)
      params.end_timestamp = Math.floor(new Date(dto.end).getTime() / 1000)
    const data = await this.newapiClient.get<any>('/api/log/', params)
    return {
      items: await this.decorateJournal(data?.items ?? []),
      total: data?.total ?? 0,
      page: data?.page ?? params.p,
      page_size: data?.page_size ?? params.page_size,
    }
  }

  async journalAll(dto: { page?: number, pageSize?: number, start?: string, end?: string }) {
    const params: Record<string, any> = {
      p: dto.page ?? 1,
      page_size: Math.min(dto.pageSize ?? 20, 100),
      type: 1,
    }
    if (dto.start)
      params.start_timestamp = Math.floor(new Date(dto.start).getTime() / 1000)
    if (dto.end)
      params.end_timestamp = Math.floor(new Date(dto.end).getTime() / 1000)
    const data = await this.newapiClient.get<any>('/api/log/', params)
    return {
      items: await this.decorateJournal(data?.items ?? []),
      total: data?.total ?? 0,
      page: data?.page ?? params.p,
      page_size: data?.page_size ?? params.page_size,
    }
  }

  /** 将上游账户关联到平台用户，列表、单人流水共用相同的中文展示。 */
  private async decorateJournal(items: any[]) {
    const ids = [...new Set(items.map(item => Number(item.user_id)).filter(id => id > 0))]
    const accounts = ids.length ? await this.accountRepo.findBy({ newapiUserId: In(ids) }) : []
    const userIds = [...new Set(accounts.map(account => account.userId))]
    const users = userIds.length
      ? await this.accountRepo.manager.getRepository(UserEntity).findBy({ id: In(userIds) })
      : []
    const usersById = new Map(users.map(user => [user.id, user]))
    const byUpstreamId = new Map(accounts.map(account => [Number(account.newapiUserId), account]))
    return items.map((item) => {
      const account = byUpstreamId.get(Number(item.user_id))
      const user = account ? usersById.get(account.userId) : undefined
      return {
        ...item,
        platform_user_id: account?.userId ?? null,
        platform_username: user?.nickname || user?.username || account?.displayName || account?.username || null,
        display_content: quotaJournalContent(item),
      }
    })
  }

  /**
   * Q6 我的用量聚合（近 N 天消耗额度/tokens/请求数）
   * new-api /api/log/stat 只返回 quota/rpm/tpm（无 tokens 与请求次数字段），
   * 额度以 stat 为准；tokens/请求数改为聚合 type=2 消费日志：
   * total 即请求数，逐条累加 prompt_tokens + completion_tokens（分页拉全，10 页上限保护）。
   */
  async myUsage(userId: number, days = 7) {
    const account = await this.requireAccount(userId)
    const now = Math.floor(Date.now() / 1000)
    const start = now - days * 86400
    const base = {
      username: account.newapiUsername,
      start_timestamp: start,
      end_timestamp: now,
    }
    const stat = await this.newapiClient.get<any>(NewapiEndpoint.logStat, base)
    let tokens = 0
    let requestCount = 0
    let fetched = 0
    for (let p = 1; p <= 10; p++) {
      const data = await this.newapiClient.get<any>('/api/log/', { ...base, type: 2, p, page_size: 100 })
      requestCount = Number(data?.total ?? 0)
      for (const item of (data?.items ?? []))
        tokens += Number(item?.prompt_tokens ?? 0) + Number(item?.completion_tokens ?? 0)
      fetched += (data?.items?.length ?? 0)
      if (fetched >= requestCount)
        break
    }
    return {
      user_id: userId,
      window_days: days,
      quota: Number(stat?.quota ?? 0),
      tokens,
      request_count: requestCount,
    }
  }

  /** 余额快捷读（K5 启用校验/Q4 前显示） */
  async balanceOf(userId: number): Promise<number | null> {
    const account = await this.accountRepo.findOneBy({ userId })
    if (isNil(account))
      return null
    const remote = await this.newapiClient.get<any>(NewapiEndpoint.userDetail(account.newapiUserId))
    return remote?.quota ?? null
  }
}
