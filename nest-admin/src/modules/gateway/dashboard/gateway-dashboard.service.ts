import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'

import { UserEntity } from '~/modules/user/user.entity'

import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwKeyEntity } from '../entities/gw-key.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { GrantService } from '../grant/grant.service'
import { GatewayRequestLogService } from '../lib/gateway-request-log.service'
import { GatewayDashboardDto } from './gateway-dashboard.dto'

/** 数据概览与调用日志共用请求去重、结果判定和测试排除规则；金额仅来自消费结算。 */

/** 1 元 = 500000 quota（new-api quota_display_type=CNY 口径，gateway README L113） */
const QUOTA_PER_YUAN = 500000
const MSG_INVALID_RANGE = '请选择有效的日期范围'

export interface DashboardRow {
  day: string
  user: string
  userId: number
  userName: string
  userAvatar: string
  model: string
  count: number
  success: number
  failures: number
  unknown: number
  attempts: number
  missingCapture: number
  tokens: number
  inputTokens: number
  outputTokens: number
  quota: number
  latencySum: number
  latencyCount: number
}

interface RowAggregate {
  day: string
  na_user_id: string | number
  model: string
  cnt: string | number
  ok_cnt: string | number
  fail_cnt: string | number
  unknown_cnt: string | number
  attempt_cnt: string | number
  missing_capture_cnt: string | number
  input_tokens: string | number
  output_tokens: string | number
  quota_raw: string | number
  latency_sum: string | number
  latency_count: string | number
}

function toNum(v: string | number | null | undefined): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

function toYuan(raw: string | number | null | undefined): number {
  return toNum(raw) / QUOTA_PER_YUAN
}

@Injectable()
export class GatewayDashboardService {
  private readonly logger = new Logger(GatewayDashboardService.name)

  constructor(
    private readonly requestLogs: GatewayRequestLogService,
    @InjectRepository(GwAccountEntity)
    private readonly accounts: Repository<GwAccountEntity>,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
    @InjectRepository(GwKeyEntity)
    private readonly keyRepo: Repository<GwKeyEntity>,
    private readonly grantService: GrantService,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
  ) {}

  async overview(dto: GatewayDashboardDto, uid: number, canViewOrg: boolean) {
    if (!uid)
      throw new ForbiddenException('未登录')
    if (dto.scope === 'org' && !canViewOrg)
      throw new ForbiddenException('无权查看组织统计')

    const { startTs, endTs } = this.resolveRange(dto)

    const accounts = dto.scope === 'org'
      ? await this.accounts.find()
      : await this.accounts.findBy({ userId: uid })
    const mapped = new Map<number, GwAccountEntity>()
    for (const account of accounts) {
      if (account.newapiUserId > 0)
        mapped.set(Number(account.newapiUserId), account)
    }
    // 性能与运行状态与日志聚合并行取数；台账读失败不阻断主统计（前端显示「—」）
    const [health, aggregates] = await Promise.all([
      this.health(dto.scope, uid).catch((e) => {
        this.logger.warn(`dashboard health read failed: ${(e as Error).message}`)
        return null
      }),
      this.aggregateSafe(mapped, startTs, endTs),
    ])
    // 个人范围未初始化模型账户：直接空结果，不发无范围约束的查询
    if (!mapped.size)
      return { rows: [] as DashboardRow[], can_view_org: canViewOrg, health }
    const memberIds = [...new Set(aggregates.map(item => mapped.get(toNum(item.na_user_id))?.userId).filter((id): id is number => id !== undefined))]
    const members = memberIds.length
      ? await this.users.find({ select: { id: true, avatar: true }, where: { id: In(memberIds) } })
      : []
    const avatars = new Map(members.map(member => [member.id, member.avatar]))
    const rows: DashboardRow[] = []
    for (const item of aggregates) {
      const account = mapped.get(toNum(item.na_user_id))
      if (!account)
        continue
      const count = toNum(item.cnt)
      if (!count)
        continue
      const inputTokens = toNum(item.input_tokens)
      const outputTokens = toNum(item.output_tokens)
      rows.push({
        day: String(item.day),
        user: String(account.userId),
        userId: account.userId,
        userName: account.displayName || account.username || `用户 #${account.userId}`,
        userAvatar: avatars.get(account.userId) || '',
        model: String(item.model),
        count,
        success: toNum(item.ok_cnt),
        failures: toNum(item.fail_cnt),
        unknown: toNum(item.unknown_cnt),
        attempts: toNum(item.attempt_cnt),
        missingCapture: toNum(item.missing_capture_cnt),
        tokens: inputTokens + outputTokens,
        inputTokens,
        outputTokens,
        quota: toYuan(item.quota_raw),
        latencySum: toNum(item.latency_sum),
        latencyCount: toNum(item.latency_count),
      })
    }
    return { rows, can_view_org: canViewOrg, health }
  }

  /**
   * 性能与运行状态（补齐原型「平台启用模型 / 组织启用 Key」两行，2026-11-05）
   *
   * - 组织范围：平台启用模型 = gw_models.status='enabled' 数量（分母为目录总数）；
   *   组织启用 Key = gw_keys.status='active' 数量（全组织，含各成员名下）。
   * - 个人范围：本人可用模型 = 有效授权集（用户/角色直授 ∩ 模型启用 ∩ 账户已初始化）；
   *   本人启用 Key = 本人名下 status='active' 的 Key。
   */
  private async health(scope: 'org' | 'self', uid: number) {
    const modelsTotal = await this.modelRepo.count()
    if (scope === 'org') {
      const [modelsEnabled, keysEnabled] = await Promise.all([
        this.modelRepo.count({ where: { status: 'enabled' } }),
        this.keyRepo.count({ where: { status: 'active' } }),
      ])
      return { scope, models_enabled: modelsEnabled, models_total: modelsTotal, keys_enabled: keysEnabled }
    }
    const [effective, keysEnabled] = await Promise.all([
      this.grantService.effective(uid),
      this.keyRepo.count({ where: { status: 'active', userId: uid } }),
    ])
    const modelsEnabled = (effective.items ?? []).filter(item => item.effective).length
    return { scope, models_enabled: modelsEnabled, models_total: modelsTotal, keys_enabled: keysEnabled }
  }

  /** 无映射账户时跳过日志聚合，避免发无范围约束的查询 */
  private async aggregateSafe(mapped: Map<number, GwAccountEntity>, startTs?: number, endTs?: number) {
    if (!mapped.size)
      return [] as RowAggregate[]
    return this.aggregate([...mapped.keys()], startTs, endTs)
  }

  /** 日期校验与自然日边界（UTC+08:00，闭区间） */
  private resolveRange(dto: GatewayDashboardDto) {
    if (dto.start === undefined && dto.end === undefined)
      return { startTs: undefined, endTs: undefined }
    const dayRe = /^\d{4}-\d{2}-\d{2}$/
    if (!dayRe.test(dto.start ?? '') || !dayRe.test(dto.end ?? ''))
      throw new BadRequestException(MSG_INVALID_RANGE)
    const startTs = Date.parse(`${dto.start}T00:00:00+08:00`) / 1000
    const endStartTs = Date.parse(`${dto.end}T00:00:00+08:00`) / 1000
    const localDate = (ts: number) => new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 10)
    if (!Number.isFinite(startTs) || !Number.isFinite(endStartTs) || endStartTs < startTs
      || localDate(startTs) !== dto.start || localDate(endStartTs) !== dto.end) {
      throw new BadRequestException(MSG_INVALID_RANGE)
    }
    return { startTs, endTs: endStartTs + 86400 - 1 }
  }

  /** 与调用日志使用同一套请求合并规则。 */
  private async aggregate(userIds: number[], startTs?: number, endTs?: number): Promise<RowAggregate[]> {
    try {
      return await this.requestLogs.aggregate(userIds, startTs, endTs) as RowAggregate[]
    }
    catch (e) {
      this.logger.error(`dashboard aggregate failed: ${(e as Error).message}`)
      throw e
    }
  }
}
