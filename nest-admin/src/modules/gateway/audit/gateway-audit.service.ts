import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { ClsService } from 'nestjs-cls'
import { Repository, SelectQueryBuilder } from 'typeorm'

import { UserEntity } from '~/modules/user/user.entity'

import { allGatewayChannels } from '../channel/channel-models'
import { GwAuditLogEntity } from '../entities/gw-audit-log.entity'
import { NewapiClientService } from '../lib/newapi-client.service'
import { GatewayAuditQueryDto } from './gateway-audit.dto'

const EXPORT_LIMIT = 5000
const SENSITIVE = /^key$|password|secret|token|credential|api_?key|access_?key|private_?key|authorization|cookie/i
const SECRET_TEXT = /\b(?:bearer\s+|(?:api[_ -]?key|access[_ -]?key|secret|password|credential|token)\s*[:=]\s*)[^\s,;]+|\bsk-[\w-]{16,}/gi

function redactText(value: string): string {
  return value.replace(SECRET_TEXT, '[redacted]')
}

export interface GatewayAuditEvent {
  operatorId: number
  category: 'channel' | 'model' | 'key' | 'authorization' | 'quota' | 'account'
  action: string
  targetType: string
  targetId: string | number
  targetName: string
  targetUserId?: number | null
  summary: string
  reason?: string | null
  beforeData?: Record<string, unknown> | null
  afterData?: Record<string, unknown> | null
  source?: 'user' | 'system'
}

function clean(value: unknown, depth = 0): unknown {
  if (value == null || typeof value === 'boolean' || typeof value === 'number')
    return value
  if (typeof value === 'string')
    return redactText(value).slice(0, 4000)
  if (value instanceof Date)
    return value.toISOString()
  if (depth >= 5)
    return '[nested data omitted]'
  if (Array.isArray(value))
    return value.slice(0, 200).map(item => clean(item, depth + 1))
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>).slice(0, 80))
      result[key] = SENSITIVE.test(key) && typeof nested !== 'boolean' ? '[redacted]' : clean(nested, depth + 1)
    return result
  }
  return String(value)
}

@Injectable()
export class GatewayAuditService {
  private readonly logger = new Logger(GatewayAuditService.name)

  constructor(
    @InjectRepository(GwAuditLogEntity)
    private readonly auditRepo: Repository<GwAuditLogEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly cls: ClsService,
    private readonly newapiClient: NewapiClientService,
  ) {}

  /** Audit failures are logged without turning a completed upstream mutation into a false API failure. */
  async record(event: GatewayAuditEvent): Promise<void> {
    try {
      const [operator, targetUser] = await Promise.all([
        event.operatorId > 0 ? this.userRepo.findOne({ where: { id: event.operatorId }, select: { id: true, username: true, nickname: true } }) : null,
        event.targetUserId ? this.userRepo.findOne({ where: { id: event.targetUserId }, select: { id: true, username: true, nickname: true } }) : null,
      ])
      const row = this.auditRepo.create({
        operatorId: event.operatorId || 0,
        operatorName: event.operatorId > 0
          ? operator ? operator.nickname || operator.username : '未记录用户名称'
          : '系统联动',
        source: event.source ?? (event.operatorId ? 'user' : 'system'),
        category: event.category,
        action: event.action,
        targetType: event.targetType,
        targetId: String(event.targetId),
        targetName: redactText(String(event.targetName ?? event.targetId)).slice(0, 200),
        targetUserId: event.targetUserId ?? null,
        targetUserName: targetUser ? targetUser.nickname || targetUser.username : null,
        summary: redactText(event.summary).slice(0, 500),
        reason: event.reason ? redactText(event.reason).slice(0, 4000) : null,
        beforeData: event.beforeData ? clean(event.beforeData) as Record<string, unknown> : null,
        afterData: event.afterData ? clean(event.afterData) as Record<string, unknown> : null,
        ip: this.cls.get('ip') || null,
        userAgent: this.cls.get('ua')?.slice(0, 500) || null,
        requestId: String(this.cls.getId() ?? '').slice(0, 64) || null,
      })
      await this.auditRepo.save((await this.presentAuthorization([row]))[0])
    }
    catch (error: any) {
      this.logger.error(`gateway audit write failed (${event.category}/${event.action}/${event.targetId}): ${error.message}`)
    }
  }

  private query(dto: GatewayAuditQueryDto): SelectQueryBuilder<GwAuditLogEntity> {
    if (dto.start_timestamp && dto.end_timestamp && dto.start_timestamp > dto.end_timestamp)
      throw new BadRequestException('开始时间不能晚于结束时间')
    const qb = this.auditRepo.createQueryBuilder('audit')
    if (dto.category)
      qb.andWhere('audit.category = :category', { category: dto.category })
    if (dto.action)
      qb.andWhere('audit.action = :action', { action: dto.action })
    if (dto.operator_id)
      qb.andWhere('audit.operatorId = :operatorId', { operatorId: dto.operator_id })
    if (dto.target_user_id)
      qb.andWhere('audit.targetUserId = :targetUserId', { targetUserId: dto.target_user_id })
    if (dto.operator_name?.trim())
      qb.andWhere('audit.operatorName ILIKE :operatorName', { operatorName: `%${dto.operator_name.trim()}%` })
    if (dto.target_user_name?.trim())
      qb.andWhere('audit.targetUserName ILIKE :targetUserName', { targetUserName: `%${dto.target_user_name.trim()}%` })
    if (dto.start_timestamp)
      qb.andWhere('audit.createdAt >= :start', { start: new Date(dto.start_timestamp * 1000) })
    if (dto.end_timestamp)
      qb.andWhere('audit.createdAt < :end', { end: new Date((dto.end_timestamp + 1) * 1000) })
    if (dto.keyword?.trim()) {
      qb.andWhere(
        '(audit.targetName ILIKE :keyword OR audit.operatorName ILIKE :keyword OR audit.targetUserName ILIKE :keyword OR audit.summary ILIKE :keyword OR audit.reason ILIKE :keyword OR audit.targetId ILIKE :keyword)',
        { keyword: `%${dto.keyword.trim()}%` },
      )
    }
    return qb
  }

  /** Store name snapshots for new grants and resolve old references without changing history. */
  private async presentAuthorization(rows: GwAuditLogEntity[]) {
    const references = new Set<string>()
    const scan = (data: any, names?: Record<string, string>) => {
      if (!data || typeof data !== 'object')
        return
      if (data.modelId != null) {
        const key = `model:${data.modelId}`
        references.add(key)
        if (names && data.modelName)
          names[key] = data.modelName
      }
      if (data.subjectId != null && ['USER', 'ROLE'].includes(data.subjectType)) {
        const key = `${data.subjectType.toLowerCase()}:${data.subjectId}`
        references.add(key)
        if (names && data.subjectName)
          names[key] = data.subjectName
      }
      for (const value of Object.values(data)) scan(value, names)
    }
    const types = { 用户: 'user', 角色: 'role', 模型: 'model' }
    for (const row of rows.filter(row => row.category === 'authorization')) {
      for (const match of `${row.targetName} ${row.summary}`.matchAll(/(用户|角色|模型)\s*#(\d+)/g))
        references.add(`${types[match[1]]}:${match[2]}`)
      scan(row.beforeData)
      scan(row.afterData)
    }
    if (!references.size)
      return rows
    const ids = (type: string) => [...references].filter(key => key.startsWith(`${type}:`)).map(key => key.split(':')[1])
    const names: Record<string, string> = {}
    try {
      const found: Array<{ key: string, name: string }> = await this.auditRepo.query(`
        SELECT 'user:' || id AS key, COALESCE(NULLIF(nickname, ''), username) AS name
          FROM sys_user WHERE id::text = ANY($1::text[])
        UNION ALL SELECT 'role:' || id, name FROM sys_role WHERE id::text = ANY($2::text[])
        UNION ALL SELECT 'model:' || id, display_name FROM gw_models WHERE id::text = ANY($3::text[])`, [ids('user'), ids('role'), ids('model')])
      for (const item of found) {
        if (item.name)
          names[item.key] = item.name
      }
    }
    catch { this.logger.warn('authorization audit name lookup unavailable') }
    return rows.map((row) => {
      if (row.category !== 'authorization')
        return row
      const rowNames = { ...names }
      scan(row.beforeData, rowNames)
      scan(row.afterData, rowNames)
      if (row.targetUserId && row.targetUserName)
        rowNames[`user:${row.targetUserId}`] = row.targetUserName
      const label = (type: string, id: unknown) => rowNames[`${type}:${id}`] || ({ user: '未记录用户名称', role: '未记录角色名称', model: '未记录模型名称' })[type]
      const replace = (text: string) => text?.replace(/(用户|角色|模型)\s*#(\d+)/g, (_, type, id) => `${type}「${label(types[type], id)}」`)
      const decorate = (data: any): any => {
        if (!data || typeof data !== 'object')
          return data
        if (Array.isArray(data))
          return data.map(decorate)
        return {
          ...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, decorate(value)])),
          ...(data.modelId != null ? { modelName: label('model', data.modelId) } : {}),
          ...(data.subjectId != null && ['USER', 'ROLE'].includes(data.subjectType)
            ? { subjectName: label(data.subjectType.toLowerCase(), data.subjectId) }
            : {}),
        }
      }
      return { ...row, targetName: replace(row.targetName), summary: replace(row.summary), beforeData: decorate(row.beforeData), afterData: decorate(row.afterData) }
    })
  }

  /** Resolve legacy numeric channel references for display; audit rows remain append-only. */
  private async present(rows: GwAuditLogEntity[]) {
    rows = await this.presentAuthorization(rows)
    const ids = new Set<string>()
    const snapshots = new Map<string, string>()
    for (const row of rows) {
      for (const match of (row.summary || '').matchAll(/渠道\s+(\d+)(?=\s|$|[，。；：、])/g)) ids.add(match[1])
      if (row.targetType === 'channel')
        ids.add(row.targetId)
      for (const data of [row.beforeData, row.afterData]) {
        for (const id of Array.isArray(data?.channelIds) ? data.channelIds : []) ids.add(String(id))
        for (const id of Object.keys(data?.upstreamMap ?? {})) ids.add(id)
        if (data?.channelNames && typeof data.channelNames === 'object') {
          for (const [id, name] of Object.entries(data.channelNames)) {
            if (typeof name === 'string' && name)
              snapshots.set(id, name)
          }
        }
      }
    }
    const names: Record<string, string> = {}
    if (ids.size) {
      // Channel audit snapshots also retain names after a channel has been deleted.
      const historical: Array<{ id: string, name: string }> = await this.auditRepo.query(`
        SELECT DISTINCT ON (target_id) target_id AS id,
          COALESCE(NULLIF(after_data->>'name',''), NULLIF(before_data->>'name',''), target_name) AS name
          FROM gw_audit_logs WHERE target_type='channel' AND target_id = ANY($1::varchar[])
            AND COALESCE(target_name,'') !~ '^渠道\\s*[0-9]+$'
          ORDER BY target_id, created_at DESC, gw_audit_logs.id DESC`, [[...ids]])
      for (const channel of historical) {
        if (channel.name)
          names[channel.id] = channel.name
      }
      if ([...ids].some(id => !names[id] && !snapshots.has(id))) {
        try {
          for (const channel of await allGatewayChannels(this.newapiClient)) {
            if (ids.has(String(channel.id)) && channel.name)
              names[channel.id] ??= String(channel.name)
          }
        }
        catch { /* Missing/deleted upstream data must not hide the audit trail. */ }
      }
    }
    return rows.map((row) => {
      const channelNames = { ...names }
      for (const data of [row.beforeData, row.afterData]) {
        if (data?.channelNames && typeof data.channelNames === 'object')
          Object.assign(channelNames, data.channelNames)
      }
      return {
        ...row,
        channelNames,
        targetName: row.targetType === 'channel' && /^渠道\s*\d+$/.test(row.targetName ?? '')
          ? channelNames[row.targetId] || '未记录渠道名称'
          : row.targetName,
        operatorName: /^用户\s*#?\d+$/.test(row.operatorName ?? '') ? '未记录用户名称' : row.operatorName,
        summary: row.summary?.replace(/渠道\s+(\d+)(?=\s|$|[，。；：、])\s*/g, (_, id) => channelNames[id] ? `渠道「${channelNames[id]}」` : '未记录名称的渠道'),
      }
    })
  }

  async list(dto: GatewayAuditQueryDto) {
    const qb = this.query(dto)
    const total = await qb.clone().getCount()
    const items = await qb.clone()
      .orderBy('audit.createdAt', 'DESC')
      .addOrderBy('audit.id', 'DESC')
      .skip(((dto.page ?? 1) - 1) * (dto.pageSize ?? 10))
      .take(dto.pageSize ?? 10)
      .getMany()
    return { items: await this.present(items), total, page: dto.page ?? 1, pageSize: dto.pageSize ?? 10 }
  }

  async detail(id: number) {
    const row = await this.auditRepo.findOneBy({ id })
    if (!row)
      throw new BadRequestException('审计记录不存在')
    return (await this.present([row]))[0]
  }

  async export(dto: GatewayAuditQueryDto) {
    const qb = this.query(dto)
    const total = await qb.clone().getCount()
    if (total > EXPORT_LIMIT)
      throw new BadRequestException(`筛选结果超过 ${EXPORT_LIMIT} 条，请缩小时间范围`)
    const items = await qb.clone()
      .orderBy('audit.createdAt', 'DESC')
      .addOrderBy('audit.id', 'DESC')
      .take(EXPORT_LIMIT)
      .getMany()
    return { items: await this.present(items), total }
  }
}
