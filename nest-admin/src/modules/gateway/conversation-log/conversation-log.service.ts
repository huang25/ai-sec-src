import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { ILike, In, Repository } from 'typeorm'
import { UserEntity } from '~/modules/user/user.entity'

import { GwAccountService } from '../account/account.service'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GatewayRequestLogService, RequestLogFilter } from '../lib/gateway-request-log.service'
import { NewapiClientService } from '../lib/newapi-client.service'
import { NewapiDbService } from '../lib/newapi-db.service'
import { ConversationLogListDto } from './conversation-log.dto'

interface LogScope { uid: number, canManage: boolean }
const SCAN_LIMIT = 5000
// 与数据概览采用相同的额度换算；单次调用不提前舍入到分。
const QUOTA_PER_YUAN = 500000

interface BillingAggregate {
  request_id: string
  user_id: string | number
  token_id: string | number
  quota_raw: string
  prompt_tokens: string
  completion_tokens: string
}

function billingKey(item: { request_id: string, user_id: string | number, token_id: string | number }) {
  return JSON.stringify([item.request_id, Number(item.user_id), Number(item.token_id)])
}

/** new-api 会话记录管理端点 */
const CONVERSATION_LOG_ENDPOINTS = {
  detail: (id: number | string) => `/api/conversation_log/${id}`,
  trace: '/api/conversation_log/trace',
} as const

/**
 * 请求列表合并消费、错误与会话记录；已采集的正文继续通过 new-api 管理接口读取。
 *
 * 元数据从共用只读查询获取，正文经 NewapiClientService 管理接口获取；平台侧不落库。
 * 平台用户过滤：platform_user_id → gw_accounts 映射 → new-api user_id。
 */
@Injectable()
export class ConversationLogService {
  private readonly logger = new Logger(ConversationLogService.name)
  private checkingCapture = false

  constructor(
    private readonly newapiClient: NewapiClientService,
    private readonly accountService: GwAccountService,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepo: Repository<GwAccountEntity>,
    private readonly newapiDb: NewapiDbService,
    private readonly requestLogs: GatewayRequestLogService,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
  ) {}

  @Interval(300000)
  async checkCaptureCoverage() {
    if (this.checkingCapture)
      return
    this.checkingCapture = true
    try {
      const accounts = await this.accountRepo.find({ select: { newapiUserId: true } })
      const userIds = accounts.map(account => Number(account.newapiUserId)).filter(id => id > 0)
      const gaps = await this.requestLogs.captureGaps(userIds)
      if (gaps.length)
        this.logger.warn(`conversation capture gaps in last 15 minutes (excluding latest 2 minutes): ${JSON.stringify(gaps)}`)
    }
    catch {
      this.logger.warn('conversation capture coverage check unavailable')
    }
    finally {
      this.checkingCapture = false
    }
  }

  /** 所有查询都先限定平台账户范围；普通用户不能通过 new-api ID 越权。 */
  private async filter(dto: ConversationLogListDto, scope: LogScope): Promise<RequestLogFilter> {
    if (!scope.uid)
      throw new ForbiddenException('未登录')
    const platformUserId = scope.canManage && dto.scope !== 'self' ? dto.platform_user_id : scope.uid
    let userIds: number[]
    if (platformUserId) {
      const account = await this.accountService.findByUserId(platformUserId)
      userIds = account?.newapiUserId ? [Number(account.newapiUserId)] : []
    }
    else {
      const accounts = await this.accountRepo.find()
      userIds = accounts.map(account => Number(account.newapiUserId)).filter(id => id > 0)
      if (dto.user_id)
        userIds = userIds.filter(id => id === dto.user_id)
    }
    if (dto.platform_username?.trim()) {
      const name = ILike(`%${dto.platform_username.trim()}%`)
      const matches = await this.userRepo.find({
        select: { id: true },
        where: [{ username: name }, { nickname: name }],
      })
      const accounts = matches.length ? await this.accountRepo.findBy({ userId: In(matches.map(user => user.id)) }) : []
      const matchingIds = new Set(accounts.map(account => Number(account.newapiUserId)))
      userIds = userIds.filter(id => matchingIds.has(id))
    }
    return {
      userIds,
      start: dto.start_timestamp,
      end: dto.end_timestamp,
      request_id: dto.request_id,
      conversation_id: dto.conversation_id,
      model_name: dto.model_name,
      token_name: dto.token_name,
      is_stream: dto.is_stream,
      result: dto.result,
    }
  }

  /** 批量读取本次已授权返回的记录，避免逐条查询及跨用户/Key 误关联。 */
  private async billing(items: any[]) {
    const targets = [...new Map(items
      .filter(item => typeof item.request_id === 'string' && item.request_id.trim()
        && Number.isSafeInteger(Number(item.user_id)) && Number(item.user_id) > 0
        && Number.isSafeInteger(Number(item.token_id)) && Number(item.token_id) >= 0)
      .map(item => [billingKey(item), item])).values()]
    if (!targets.length)
      return { byKey: new Map<string, BillingAggregate>(), unavailable: false }
    try {
      // request_id 已有索引；仅按当前返回记录的精确标识查询，不扫描日期内全部日志。
      const rows = await this.newapiDb.query<BillingAggregate>(`
        WITH targets AS (
          SELECT DISTINCT * FROM unnest($1::text[], $2::bigint[], $3::bigint[])
            AS t(request_id, user_id, token_id)
        )
        SELECT l.request_id, l.user_id, l.token_id,
               sum(l.quota)::text AS quota_raw,
               sum(l.prompt_tokens)::text AS prompt_tokens,
               sum(l.completion_tokens)::text AS completion_tokens
          FROM logs l
          JOIN targets t ON l.request_id = t.request_id
                        AND l.user_id = t.user_id AND l.token_id = t.token_id
         WHERE l.type = 2 AND coalesce(l.content, '') <> 'Model test'
         GROUP BY l.request_id, l.user_id, l.token_id`, [
        targets.map(item => item.request_id),
        targets.map(item => Number(item.user_id)),
        targets.map(item => Number(item.token_id)),
      ])
      return { byKey: new Map(rows.map(row => [billingKey(row), row])), unavailable: false }
    }
    catch {
      // 计费库暂不可用时仍允许浏览会话，金额保持 null，不能伪装为零消费。
      this.logger.warn('conversation log billing lookup unavailable')
      return { byKey: new Map<string, BillingAggregate>(), unavailable: true }
    }
  }

  private async decorate(items: any[], lookupBilling = true) {
    const ids = [...new Set(items.map(item => Number(item.user_id)).filter(Boolean))]
    const [accounts, billing] = await Promise.all([
      ids.length ? this.accountRepo.findBy({ newapiUserId: In(ids) }) : [],
      lookupBilling ? this.billing(items) : { byKey: new Map<string, BillingAggregate>(), unavailable: false },
    ])
    const byId = new Map<number, GwAccountEntity>(accounts.map(account => [Number(account.newapiUserId), account] as const))
    const userIds = [...new Set(accounts.map(account => account.userId))]
    const users = userIds.length ? await this.userRepo.findBy({ id: In(userIds) }) : []
    const usersById = new Map(users.map(user => [user.id, user]))
    return items.map(({ request_body, response_body, ...item }) => {
      const charge = billing.byKey.get(billingKey(item))
      const account = byId.get(Number(item.user_id))
      const user = account ? usersById.get(account.userId) : undefined
      return {
        ...item,
        platform_user_id: account?.userId ?? null,
        platform_username: user?.nickname || user?.username || account?.displayName || account?.username || null,
        ...(lookupBilling
          ? {
              capture_status: 'captured',
              result: item.status_code >= 200 && item.status_code < 300
                && !['error', 'failed', 'cancelled', 'incomplete'].includes(item.finish_reason)
                ? 'success'
                : item.status_code > 0 ? 'failure' : 'unknown',
              billing_status: charge ? 'settled' : billing.unavailable ? 'unavailable' : 'missing',
              quota_raw: charge?.quota_raw ?? null,
              amount: charge ? Number(charge.quota_raw) / QUOTA_PER_YUAN : null,
              prompt_tokens: charge ? Number(charge.prompt_tokens) : null,
              completion_tokens: charge ? Number(charge.completion_tokens) : null,
            }
          : {}),
      }
    })
  }

  async list(dto: ConversationLogListDto, scope: LogScope) {
    const filter = await this.filter(dto, scope)
    const data = await this.requestLogs.list(filter, dto.page ?? 1, dto.pageSize ?? 10)
    return { ...data, items: await this.decorate(data.items, false), can_manage: scope.canManage }
  }

  async export(dto: ConversationLogListDto, scope: LogScope) {
    const data = await this.requestLogs.list(await this.filter(dto, scope), 1, SCAN_LIMIT + 1)
    if (data.total > SCAN_LIMIT)
      throw new BadRequestException('筛选结果超过 5000 条，请缩小时间范围后导出')
    return { ...data, items: await this.decorate(data.items, false) }
  }

  /** 会话记录详情（含请求/响应体） */
  async detail(id: number, scope: LogScope) {
    if (!scope.uid)
      throw new ForbiddenException('未登录')
    const filter = await this.filter(new ConversationLogListDto(), scope)
    const data = await this.requestLogs.list({ ...filter, id })
    const item = data.items[0]
    if (!item)
      throw new NotFoundException('调用记录不存在或无权查看')
    const [metadata] = await this.decorate([item], false)
    if (item.capture_status === 'missing')
      return { ...metadata, request_body: null, response_body: null }
    const capture = await this.newapiClient.get<any>(CONVERSATION_LOG_ENDPOINTS.detail(item.id))
    if (!capture || Number(capture.user_id) !== item.user_id || Number(capture.token_id) !== item.token_id)
      throw new NotFoundException('会话详情不存在')
    return { ...capture, ...metadata }
  }

  /** 会话 trace（按会话 ID 分组；无 ID 记录按消息前缀链串联为推断会话组） */
  async trace(id: number) {
    const anchor = await this.newapiClient.get<any>(CONVERSATION_LOG_ENDPOINTS.detail(id))
    if (!anchor)
      throw new NotFoundException('调用记录不存在')
    const turns = await this.newapiClient.get<any[]>(CONVERSATION_LOG_ENDPOINTS.trace, { id })
    const scopedTurns = (Array.isArray(turns) ? turns : []).filter(turn =>
      Number(turn.user_id) === Number(anchor.user_id) && Number(turn.token_id) === Number(anchor.token_id),
    )
    const metadata = await this.decorate(scopedTurns)
    const list = scopedTurns.map((turn, index) => ({ ...turn, ...metadata[index] }))
    const groups: Array<{ conversation_id: string | null, inferred: boolean, turns: any[] }> = []
    const byConv = new Map<string, any[]>()
    const idLess: any[] = []
    for (const t of list) {
      const conv = t?.conversation_id
      if (conv) {
        if (!byConv.has(conv))
          byConv.set(conv, [])
        byConv.get(conv)!.push(t)
      }
      else {
        idLess.push(t)
      }
    }
    for (const [conv, turnsOfGroup] of byConv)
      groups.push({ conversation_id: conv, inferred: false, turns: turnsOfGroup })
    // 无会话 ID 记录：按消息前缀链串成推断会话组
    for (const chain of this.chainIdLessTurns(idLess))
      groups.push({ conversation_id: null, inferred: chain.length > 1, turns: chain })
    // 组内按时间升序（对话时序）
    for (const g of groups)
      g.turns.sort((a, b) => (a?.created_at ?? 0) - (b?.created_at ?? 0))
    return groups
  }

  /**
   * 无会话 ID 记录的前缀链串联（方案 A）。
   *
   * 智能体直连 new-api 调用（不带 X-Conversation-Id 头）产生 conversation_id
   * 为空的记录，但其多轮请求消息是严格累积的：后一轮 request_body 的消息数组
   * 以本轮为公共前缀。按时间顺序将该特征作为同一（推断）会话的延续依据；
   * 无法比较（非数组消息格式/解析失败）或与所有链尾都不延续的记录独立成链。
   */
  private chainIdLessTurns(turns: any[]): any[][] {
    const sorted = [...turns].sort(
      (a, b) => (a?.created_at ?? 0) - (b?.created_at ?? 0) || (a?.id ?? 0) - (b?.id ?? 0),
    )
    interface Chain { turns: any[], tailMsgs: unknown[] | null }
    const chains: Chain[] = []

    // 提取请求体的消息数组（openai/claude=messages；gemini=contents；responses=input 数组）
    const messagesOf = (raw: any): unknown[] | null => {
      try {
        const body = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (!body || typeof body !== 'object')
          return null
        const msgs = body.messages ?? body.contents ?? body.input
        return Array.isArray(msgs) ? (msgs as unknown[]) : null
      }
      catch {
        return null
      }
    }

    for (const t of sorted) {
      const msgs = messagesOf(t?.request_body)
      let matched: Chain | undefined
      if (msgs && msgs.length > 0) {
        // 从最近的链开始匹配（多会话交错时优先延续时间上最近的链）
        for (let i = chains.length - 1; i >= 0; i--) {
          const tail = chains[i].tailMsgs
          if (!tail || tail.length === 0 || tail.length > msgs.length)
            continue
          let k = 0
          while (k < tail.length && JSON.stringify(tail[k]) === JSON.stringify(msgs[k]))
            k++
          if (k === tail.length) {
            matched = chains[i]
            break
          }
        }
      }
      if (matched) {
        matched.turns.push(t)
        matched.tailMsgs = msgs
      }
      else {
        chains.push({ turns: [t], tailMsgs: msgs })
      }
    }
    return chains.map(c => c.turns)
  }
}
