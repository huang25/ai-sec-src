import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { ClsService } from 'nestjs-cls'

import { Between, LessThan, Like, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'

import { AuditDeptScopeEntity } from '~/modules/user/audit-dept-scope.entity'
import { UserEntity } from '~/modules/user/user.entity'

import { BusinessEventDto, CreateOperationLogDto, OperationLogQueryDto } from '../dto/log.dto'
import { OperationLogEntity } from '../entities/operation-log.entity'

/** 需要脱敏的字段名匹配规则（不区分大小写） */
const SENSITIVE_FIELD_PATTERNS = [
  /password/i,
  /secret/i,
  /token/i,
  /credential/i,
  /api_?key/i,
  /access_?key/i,
  /private_?key/i,
  /authorization/i,
  /cookie/i,
]

/**
 * 脱敏敏感值：保留首尾各 2 位，中间用 *** 代替（需求 B-R-85）
 *
 * 例：password → pa***rd，sk-abcdef123456 → sk***56
 * 长度 ≤ 4 时直接返回 ****（无法保留足够位数）
 */
function maskValue(value: unknown): string {
  if (value === null || value === undefined)
    return '****'
  const str = String(value)
  if (str.length <= 4)
    return '****'
  return `${str.slice(0, 2)}***${str.slice(-2)}`
}

/**
 * 递归脱敏对象中的敏感字段
 *
 * 完整密钥、登录口令、认证请求头不得进入日志（详设 8.1 / B-R-85）。
 * 对 detail 和 summary 中嵌套的敏感字段递归脱敏，保留首尾各 2 位。
 */
function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined)
    return value
  if (typeof value === 'string')
    return value
  if (Array.isArray(value))
    return value.map(sanitizeValue)
  if (typeof value === 'object') {
    const result: Record<string, any> = {}
    for (const [key, val] of Object.entries(value as Record<string, any>)) {
      if (SENSITIVE_FIELD_PATTERNS.some(pattern => pattern.test(key)))
        result[key] = maskValue(val)
      else
        result[key] = sanitizeValue(val)
    }
    return result
  }
  return value
}

/**
 * 脱敏 summary 字符串中的敏感信息
 *
 * 移除可能出现在摘要文本中的密钥片段（如 Bearer token）。
 */
function sanitizeSummary(summary: string): string {
  if (!summary)
    return summary
  // 脱敏摘要中的 Bearer token 和 sk- 密钥片段（保留首尾各 2 位）
  return summary
    .replace(/Bearer\s+([\w.-]+)/gi, (_, token) => `Bearer ${maskValue(token)}`)
    .replace(/sk-[a-zA-Z0-9]{20,}/g, token => maskValue(token))
}

@Injectable()
export class OperationLogService {
  private readonly logger = new Logger(OperationLogService.name)

  constructor(
    @InjectRepository(OperationLogEntity)
    private readonly operationLogRepository: Repository<OperationLogEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(AuditDeptScopeEntity)
    private readonly auditDeptScopeRepository: Repository<AuditDeptScopeEntity>,
    private readonly cls: ClsService,
  ) {}

  /**
   * 写入操作日志（各业务模块手动调用）
   *
   * 写入前对 summary 和 detail 进行脱敏处理。
   * ip/ua 在调用方未传时自动从 CLS 请求上下文获取。
   * 写入失败仅记录错误日志，不阻断主业务流程。
   */
  async create(dto: CreateOperationLogDto): Promise<void> {
    try {
      // 当调用方未传 operatorName 但有 operatorId 时，自动查询用户名快照
      let operatorName = dto.operatorName
      if (!operatorName && dto.operatorId > 0) {
        try {
          const user = await this.userRepository.findOneBy({ id: dto.operatorId })
          if (user)
            operatorName = user.username
        }
        catch {
          // 查询失败不阻断日志写入，operatorName 留空
        }
      }

      await this.operationLogRepository.save({
        source: dto.source ?? 'platform',
        operatorId: dto.operatorId,
        operatorName,
        targetUserId: dto.targetUserId,
        targetUserName: dto.targetUserName,
        module: dto.module,
        action: dto.action,
        targetType: dto.targetType,
        targetId: dto.targetId,
        targetName: dto.targetName,
        summary: dto.summary ? sanitizeSummary(dto.summary) : undefined,
        detail: dto.detail ? sanitizeValue(dto.detail) as Record<string, any> : undefined,
        result: dto.result ?? 'success',
        errorMsg: dto.errorMsg,
        ip: dto.ip ?? this.cls.get('ip') ?? undefined,
        ua: dto.ua ?? this.cls.get('ua') ?? undefined,
        requestId: dto.requestId,
        eventId: dto.eventId,
        taskId: dto.taskId,
      })
    }
    catch (e: any) {
      // 日志写入失败不阻断主业务流程
      this.logger.error(`写入操作日志失败: ${e.message}`, e.stack)
    }
  }

  /**
   * 接收业务执行关键事件（pi 工作流提交）
   *
   * 事件类型映射：
   * - submit → 任务创建
   * - confirm → 用户确认
   * - approve/reject → 审批通过/拒绝
   * - complete/fail/cancel → 任务完成/失败/取消
   *
   * 幂等去重（需求 B-R-86）：以 (request_id, action, object_id) 三元组或
   * 上报方提供的 event_id 去重，重复投递不产生重复记录。
   */
  async recordBusinessEvent(dto: BusinessEventDto): Promise<void> {
    // 幂等校验：优先按 eventId 去重，其次按 (requestId, action, taskId) 三元组去重
    const dedupeCondition = dto.eventId
      ? { eventId: dto.eventId }
      : dto.requestId
        ? { requestId: dto.requestId, action: dto.action, targetId: dto.taskId }
        : null

    if (dedupeCondition) {
      const exists = await this.operationLogRepository.findOneBy(dedupeCondition as any)
      if (exists) {
        this.logger.log(`业务事件已存在，跳过重复写入: action=${dto.action} taskId=${dto.taskId}`)
        return
      }
    }

    await this.create({
      source: 'business',
      operatorId: dto.operatorId,
      operatorName: dto.operatorName,
      module: 'business',
      action: dto.action,
      targetType: 'task',
      targetId: dto.taskId,
      summary: dto.summary,
      detail: dto.detail
        ? { ...dto.detail, workflowVersion: dto.workflowVersion, targetSystem: dto.targetSystem }
        : { workflowVersion: dto.workflowVersion, targetSystem: dto.targetSystem },
      result: dto.result ?? 'success',
      errorMsg: dto.errorMsg,
      ip: dto.ip,
      requestId: dto.requestId,
      eventId: dto.eventId,
      taskId: dto.taskId,
    })
  }

  /**
   * 分页查询操作日志
   *
   * 支持按操作者、模块、动作、对象类型、对象名称、结果、时间范围筛选。
   * 数据范围按身份自动过滤：
   *   - 管理员（roles 包含 admin）→ 返回全部记录
   *   - 审计人员（isAuditor=1）→ 返回授权部门下用户的记录
   *   - 普通用户 → 仅返回本人记录
   */
  async list(dto: OperationLogQueryDto, user?: IAuthUser): Promise<Pagination<OperationLogEntity>> {
    const queryBuilder = this.operationLogRepository
      .createQueryBuilder('op_log')
      .where({
        ...(dto.module && { module: dto.module }),
        ...(dto.action && { action: dto.action }),
        ...(dto.targetType && { targetType: dto.targetType }),
        ...(dto.result && { result: dto.result }),
        ...(dto.operatorName && { operatorName: Like(`%${dto.operatorName}%`) }),
        ...(dto.targetName && { targetName: Like(`%${dto.targetName}%`) }),
        ...(dto.time && dto.time.length === 2 && { createdAt: Between(dto.time[0], dto.time[1]) }),
      })

    // 数据范围过滤
    if (user) {
      const isAdmin = user.roles?.includes('admin')

      if (isAdmin) {
        // 管理员：不加过滤，返回全部记录
      }
      else if (user.isAuditor === 1) {
        // 审计人员：查授权部门 ID 集合 → 查这些部门下的用户 ID 集合 → 过滤
        const scopes = await this.auditDeptScopeRepository.find({
          where: { auditorId: user.uid, status: 1 },
        })

        if (scopes.length === 0) {
          // 未配置部门范围，返回空列表
          queryBuilder.andWhere('1 = 0')
        }
        else {
          const deptIds = scopes.map(s => s.deptId)
          // 查询这些部门下的用户 ID 集合
          const deptUsers = await this.userRepository
            .createQueryBuilder('user')
            .leftJoin('user.dept', 'dept')
            .where('dept.id IN (:...deptIds)', { deptIds })
            .select(['user.id'])
            .getMany()
          const userIds = deptUsers.map(u => u.id)

          if (userIds.length === 0) {
            // 授权部门下无用户，返回空列表
            queryBuilder.andWhere('1 = 0')
          }
          else {
            queryBuilder.andWhere(
              '(op_log.operatorId IN (:...userIds) OR op_log.targetUserId IN (:...userIds))',
              { userIds },
            )
          }
        }
      }
      else {
        // 普通用户：仅返回本人记录
        queryBuilder.andWhere('op_log.operatorId = :uid', { uid: user.uid })
      }
    }

    queryBuilder.orderBy('op_log.createdAt', 'DESC')

    return paginate<OperationLogEntity>(queryBuilder, {
      page: dto.page,
      pageSize: dto.pageSize,
    })
  }

  /**
   * 导出操作日志（全量分页拉取，返回数组）
   *
   * 复用 list() 的查询条件构建逻辑，分页拉取全部匹配数据。
   * 未选择日期时导出全部匹配记录，选择日期时由 DTO 校验范围。
   * 导出结果受相同数据范围限制（需求 8.2）。
   */
  async exportData(dto: OperationLogQueryDto, user?: IAuthUser): Promise<OperationLogEntity[]> {
    const allItems: OperationLogEntity[] = []
    const pageSize = 500
    let page = 1
    let hasMore = true

    while (hasMore) {
      const result = await this.list({ ...dto, page, pageSize }, user)
      allItems.push(...result.items)
      hasMore = allItems.length < result.meta.totalItems
      page++
    }

    return allItems
  }

  /**
   * 查询单条操作日志详情
   */
  async findOne(id: number): Promise<OperationLogEntity> {
    const log = await this.operationLogRepository.findOneBy({ id })
    if (!log)
      throw new BusinessException(ErrorEnum.SYSTEM_LOG_NOT_FOUND)
    return log
  }

  /** 清理过期日志（定时任务调用） */
  async clearLogBeforeTime(time: Date): Promise<void> {
    await this.operationLogRepository.delete({ createdAt: LessThan(time) })
  }
}
