import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'

import { GatewayAuditService } from '../audit/gateway-audit.service'
import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwModelGrantEntity } from '../entities/gw-model-grant.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { GwConvergeService } from '../key/gw-converge.service'

/** 授权对象类型（与 GwModelGrantEntity.subjectType 对应） */
export enum GwGrantSubjectType {
  /** 平台用户直授 */
  USER = 'USER',
  /** 平台角色直授 */
  ROLE = 'ROLE',
}

/** 授权状态（与 GwModelGrantEntity.status 对应） */
export enum GwGrantStatus {
  /** 有效（部分唯一索引只约束 active 行） */
  ACTIVE = 'active',
  /** 已撤销（保留审计痕迹） */
  REVOKED = 'revoked',
  /** 已过期（查询期推导） */
  EXPIRED = 'expired',
}

/**
 * 模型授权台账（决策 3）
 *
 * - 授权事实：用户直授 ∪ 角色直授，全部落 gw_model_grants；
 * - 有效集 = (用户直授 ∪ 角色直授) ∩ (模型启用 ∩ 账户已初始化)；
 * - 调用期强制校验由 Token model_limits 承担：授权变更（replace/revoke）即入队，
 *   GwConvergeService 30s 内重算受影响用户全部 Key 的白名单（M11）；
 * - M11 收敛进度 = convergeService.status()。
 */
@Injectable()
export class GrantService {
  private readonly logger = new Logger(GrantService.name)

  constructor(
    @InjectRepository(GwModelGrantEntity)
    private readonly grantRepository: Repository<GwModelGrantEntity>,
    @InjectRepository(GwModelEntity)
    private readonly modelRepository: Repository<GwModelEntity>,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepository: Repository<GwAccountEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly convergeService: GwConvergeService,
    private readonly gatewayAudit: GatewayAuditService,
  ) {}

  /** 授权操作的数据源不依赖模型目录查看权限，也不暴露渠道和计价配置。 */
  async modelOptions() {
    const models = await this.modelRepository.find({
      select: { id: true, displayName: true, status: true },
      order: { displayName: 'ASC', id: 'ASC' },
    })
    return { items: models.map(({ id, displayName, status }) => ({ id, displayName, status })) }
  }

  /** M9 授权台账查询 */
  async list(query: {
    page?: number
    pageSize?: number
    subjectType?: GwGrantSubjectType
    subjectId?: number
    modelId?: number
    activeOnly?: boolean
  }) {
    const page = query.page ?? 1
    const pageSize = query.pageSize ?? 10

    const qb = this.grantRepository.createQueryBuilder('grant')
    if (query.subjectType)
      qb.andWhere('grant.subjectType = :subjectType', { subjectType: query.subjectType })
    if (query.subjectId)
      qb.andWhere('grant.subjectId = :subjectId', { subjectId: query.subjectId })
    if (query.modelId)
      qb.andWhere('grant.modelId = :modelId', { modelId: query.modelId })
    if (query.activeOnly !== false) {
      // 有效 = active 且未过期（expires_at 只影响生效，不改变落库 status）
      qb.andWhere('grant.status = :status', { status: GwGrantStatus.ACTIVE })
      qb.andWhere('(grant.expiresAt IS NULL OR grant.expiresAt > :now)', { now: new Date() })
    }

    const [items, total] = await qb
      .orderBy('grant.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    // 拼模型名与对象名，便于列表直接展示
    const modelIds = [...new Set(items.map(g => g.modelId))]
    const models = modelIds.length
      ? await this.modelRepository.find({ where: { id: In(modelIds) } })
      : []
    const modelMap = new Map(models.map(m => [m.id, m]))

    const subjectNames = await this.resolveSubjectNames(items)

    const now = Date.now()
    return {
      items: items.map((g) => {
        const model = modelMap.get(g.modelId)
        // 已过期的 active 行在查询期推导为 expired（落库 status 不变，避免影响部分唯一索引）
        const status
          = g.status === GwGrantStatus.ACTIVE && g.expiresAt && g.expiresAt.getTime() <= now
            ? GwGrantStatus.EXPIRED
            : g.status
        return {
          ...g,
          status,
          modelDisplayName: model?.displayName ?? null,
          subjectName: subjectNames.get(`${g.subjectType}:${g.subjectId}`) ?? null,
        }
      }),
      total,
      page,
      pageSize,
    }
  }

  /**
   * M7 全量替换对象的授权集
   *
   * 幂等语义：以请求 items 为准——存量 active 中不在请求里的全部撤销，
   * 请求里的缺失项补建（已 active 的跳过，不重复建行）。
   * 模型必须存在于目录（不要求 enabled，draft 也可预授权）。
   */
  async replace(dto: {
    subjectType: GwGrantSubjectType
    subjectId: number
    items: { model_id: number, note?: string, expires_at?: string }[]
    operatorId: number
  }) {
    await this.assertSubjectExists(dto.subjectType, dto.subjectId)
    let beforeGrants: GwModelGrantEntity[] = []
    let afterGrants: GwModelGrantEntity[] = []

    const modelIds = dto.items.map(i => i.model_id)
    if (new Set(modelIds).size !== modelIds.length)
      throw new BadRequestException('授权集内有重复的模型')

    const models = modelIds.length
      ? await this.modelRepository.find({ where: { id: In(modelIds) } })
      : []
    const foundIds = new Set(models.map(m => m.id))
    const missing = modelIds.filter(id => !foundIds.has(id))
    if (missing.length)
      throw new BadRequestException(`以下模型不存在：${missing.join(', ')}`)

    const result = await this.grantRepository.manager.transaction(async (manager) => {
      beforeGrants = await manager.find(GwModelGrantEntity, {
        where: { subjectType: dto.subjectType, subjectId: dto.subjectId, status: GwGrantStatus.ACTIVE },
      })
      // 1) 撤销存量 active 授权：不在请求里的全部撤销；
      //    在请求里的若已过期也一并撤销（其 status 落库仍是 active，
      //    不撤会撞 uq_gw_grants_active 部分唯一索引，且续期无法生效）
      const revokeQb = manager
        .createQueryBuilder()
        .update(GwModelGrantEntity)
        .set({ status: GwGrantStatus.REVOKED })
        .where('subject_type = :st AND subject_id = :sid AND status = :active', {
          st: dto.subjectType,
          sid: dto.subjectId,
          active: GwGrantStatus.ACTIVE,
        })
      if (modelIds.length) {
        revokeQb.andWhere(
          '(model_id NOT IN (:...ids) OR (expires_at IS NOT NULL AND expires_at <= now()))',
          { ids: modelIds },
        )
      }
      const revokeResult = await revokeQb.execute()
      let revokedCount = revokeResult.affected ?? 0

      // 2) 补建授权：存量 active 行仅当参数一致（note/expires_at 未变）才跳过；
      //    参数变化（含改过期时间）则撤销旧行后重建，保证 M7 语义完整可预期
      const existing = await manager.find(GwModelGrantEntity, {
        where: {
          subjectType: dto.subjectType as any,
          subjectId: dto.subjectId,
          status: GwGrantStatus.ACTIVE as any,
          ...(modelIds.length ? { modelId: In(modelIds) } : {}),
        },
      })
      const existingMap = new Map(existing.map(g => [g.modelId, g]))

      let grantedCount = 0
      for (const item of dto.items) {
        const newNote = item.note ?? null
        const newExp = item.expires_at ? new Date(item.expires_at) : null
        const ex = existingMap.get(item.model_id)
        if (ex) {
          const noteChanged = (ex.note ?? null) !== newNote
          const oldExpMs = ex.expiresAt ? ex.expiresAt.getTime() : null
          const expChanged = oldExpMs !== (newExp ? newExp.getTime() : null)
          if (!noteChanged && !expChanged)
            continue // 幂等：参数完全一致，跳过
          // 参数变化：撤销旧行后重建（旧行未过期时批量撤销不覆盖，须单独撤）
          await manager.update(GwModelGrantEntity, ex.id, { status: GwGrantStatus.REVOKED })
          revokedCount++
        }
        await manager.insert(GwModelGrantEntity, {
          subjectType: dto.subjectType,
          subjectId: dto.subjectId,
          modelId: item.model_id,
          grantedBy: dto.operatorId,
          note: newNote,
          expiresAt: newExp,
          status: GwGrantStatus.ACTIVE,
        })
        grantedCount++
      }

      this.logger.log(
        `[授权] 全量替换 ${dto.subjectType}:${dto.subjectId} → 授予 ${grantedCount}，撤销 ${revokedCount}，operator=${dto.operatorId}`,
      )
      if (grantedCount + revokedCount > 0) {
        afterGrants = await manager.find(GwModelGrantEntity, {
          where: { subjectType: dto.subjectType, subjectId: dto.subjectId, status: GwGrantStatus.ACTIVE },
        })
      }
      return {
        subjectType: dto.subjectType,
        subjectId: dto.subjectId,
        granted: grantedCount,
        revoked: revokedCount,
        convergeRequired: grantedCount + revokedCount > 0,
      }
    })

    // 事务提交后入队收敛（决策 3：变更 30s 内写回该对象全部用户的 Token model_limits）
    if (result.convergeRequired) {
      await this.convergeService
        .enqueueBySubject(dto.subjectType, dto.subjectId)
        .catch((e: any) => this.logger.error(`enqueue converge failed: ${e.message}`))

      const userTarget = dto.subjectType === GwGrantSubjectType.USER ? dto.subjectId : null
      await this.gatewayAudit.record({
        operatorId: dto.operatorId,
        category: 'authorization',
        action: 'replace',
        targetType: dto.subjectType.toLowerCase(),
        targetId: dto.subjectId,
        targetName: `${dto.subjectType === GwGrantSubjectType.USER ? '用户' : '角色'} #${dto.subjectId}`,
        targetUserId: userTarget,
        summary: `替换${dto.subjectType === GwGrantSubjectType.USER ? '用户' : '角色'}授权：授予 ${result.granted} 项，撤销 ${result.revoked} 项`,
        beforeData: { grants: beforeGrants.map(grant => this.grantAuditData(grant)) },
        afterData: { grants: afterGrants.map(grant => this.grantAuditData(grant)) },
      })
    }
    return result
  }

  /** M8 单条撤销 */
  async revoke(id: number, operatorId: number, reason?: string) {
    const grant = await this.grantRepository.findOne({ where: { id } })
    if (!grant)
      throw new NotFoundException('授权记录不存在')
    if (grant.status === GwGrantStatus.REVOKED) {
      throw new ConflictException(
        '该授权已是撤销状态（幂等：重复撤销不产生副作用）',
      )
    }

    const beforeData = this.grantAuditData(grant)

    grant.status = GwGrantStatus.REVOKED
    grant.note = reason ? `${grant.note ? `${grant.note}；` : ''}撤销原因：${reason}` : grant.note
    await this.grantRepository.save(grant)

    await this.gatewayAudit.record({
      operatorId,
      category: 'authorization',
      action: 'revoke',
      targetType: 'grant',
      targetId: grant.id,
      targetName: `${grant.subjectType === GwGrantSubjectType.USER ? '用户' : '角色'} #${grant.subjectId} / 模型 #${grant.modelId}`,
      targetUserId: grant.subjectType === GwGrantSubjectType.USER ? grant.subjectId : null,
      summary: `撤销模型 #${grant.modelId} 的授权`,
      reason,
      beforeData,
      afterData: this.grantAuditData(grant),
    })

    // 事务提交后入队收敛（USER 直授入队本人；ROLE 直授入队其全部成员）
    await this.convergeService
      .enqueueBySubject(grant.subjectType, grant.subjectId)
      .catch((e: any) => this.logger.error(`enqueue converge failed: ${e.message}`))

    this.logger.log(`[授权] 撤销 id=${id} ${grant.subjectType}:${grant.subjectId} → model=${grant.modelId} operator=${operatorId}`)
    return { id, status: GwGrantStatus.REVOKED, convergeRequired: true }
  }

  private grantAuditData(grant: Partial<GwModelGrantEntity>) {
    return {
      id: grant.id,
      subjectType: grant.subjectType,
      subjectId: grant.subjectId,
      modelId: grant.modelId,
      status: grant.status,
      note: grant.note ?? null,
      expiresAt: grant.expiresAt ?? null,
    }
  }

  /**
   * M10 用户有效授权集
   *
   * 有效集 = (用户直授 ∪ 角色直授) ∩ (模型启用 ∩ 账户已初始化)。
   * Key 表单数据源：只回模型 id + 对外名，含未生效原因标注。
   */
  async effective(userId: number) {
    // 用户直授 ∪ 角色直授（active 且未过期）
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
    if (!modelIds.length)
      return { userId, items: [] }

    const models = await this.modelRepository.find({ where: { id: In(modelIds) } })
    // 账户初始化状态（未开通 → 授权暂不生效）。
    // 注意：用 ORM 而非原生 SQL——荣磊实体 GwAccountEntity.userId 未指定列名，
    // 实际落库列名为驼峰 "userId"，原生 SQL 写 user_id 会 500
    const account = await this.accountRepository.findOne({
      where: { userId },
      select: { id: true, userId: true, initStatus: true },
    })
    const accountReady = account?.initStatus === 'initialized'

    const items = models.map((m) => {
      const enabled = m.status === 'enabled'
      return {
        modelId: m.id,
        displayName: m.displayName,
        enabled,
        /** 有效：模型启用 && 账户已初始化 */
        effective: enabled && accountReady,
        reason: !enabled ? '模型未启用' : (!accountReady ? '额度账户未初始化' : null),
      }
    })

    return { userId, items }
  }

  /**
   * M11 收敛进度（真实实现：读 GwConvergeService 队列）
   */
  async convergeStatus() {
    return this.convergeService.status()
  }

  /** 校验授权对象存在（用户/角色） */
  private async assertSubjectExists(subjectType: GwGrantSubjectType, subjectId: number) {
    if (subjectType === GwGrantSubjectType.USER) {
      const rows = await this.dataSource.query(
        `select id from sys_user where id = $1`,
        [subjectId],
      )
      if (!rows.length)
        throw new BadRequestException(`平台用户不存在：${subjectId}`)
    }
    else {
      const rows = await this.dataSource.query(
        `select id from sys_role where id = $1`,
        [subjectId],
      )
      if (!rows.length)
        throw new BadRequestException(`角色不存在：${subjectId}`)
    }
  }

  /** 批量解析对象名称（用户/角色） */
  private async resolveSubjectNames(grants: GwModelGrantEntity[]): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    const userIds = grants.filter(g => g.subjectType === GwGrantSubjectType.USER).map(g => g.subjectId)
    const roleIds = grants.filter(g => g.subjectType === GwGrantSubjectType.ROLE).map(g => g.subjectId)

    if (userIds.length) {
      const rows = await this.dataSource.query(
        `select id, username, coalesce(nickname, username) as display from sys_user where id = any($1)`,
        [userIds],
      )
      for (const r of rows)
        map.set(`USER:${Number(r.id)}`, r.display)
    }
    if (roleIds.length) {
      const rows = await this.dataSource.query(
        `select id, name from sys_role where id = any($1)`,
        [roleIds],
      )
      for (const r of rows)
        map.set(`ROLE:${Number(r.id)}`, r.name)
    }
    return map
  }
}
