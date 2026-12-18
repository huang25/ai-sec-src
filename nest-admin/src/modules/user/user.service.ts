import { BadRequestException, Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectEntityManager, InjectRepository } from '@nestjs/typeorm'
import Redis from 'ioredis'
import { isEmpty, isNil } from 'lodash'
import { EntityManager, In, Like, Repository } from 'typeorm'

import { InjectRedis } from '~/common/decorators/inject-redis.decorator'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { ROOT_ROLE_ID, SYS_USER_INITPASSWORD } from '~/constants/system.constant'
import { genAuthPermKey, genAuthPVKey, genAuthTokenKey, genOnlineUserKey } from '~/helper/genRedisKey'

import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'
import { AccountUpdateDto } from '~/modules/auth/dto/account.dto'
import { RegisterDto } from '~/modules/auth/dto/auth.dto'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { QQService } from '~/shared/helper/qq.service'

import { md5, randomValue } from '~/utils'

import { AccessTokenEntity } from '../auth/entities/access-token.entity'
import { UserEvents } from '../gateway/account/user-event.listener'
import { DeptEntity } from '../system/dept/dept.entity'
import { ParamConfigService } from '../system/param-config/param-config.service'

import { RoleEntity } from '../system/role/role.entity'

import { AuditDeptScopeEntity } from './audit-dept-scope.entity'
import { UserStatus } from './constant'
import { PasswordUpdateDto } from './dto/password.dto'
import { UserDto, UserQueryDto, UserUpdateDto } from './dto/user.dto'
import { UserEntity } from './user.entity'
import { AccountInfo } from './user.model'

@Injectable()
export class UserService {
  constructor(
    @InjectRedis()
    private readonly redis: Redis,
    private readonly eventEmitter: EventEmitter2,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(RoleEntity)
    private readonly roleRepository: Repository<RoleEntity>,
    @InjectRepository(AuditDeptScopeEntity)
    private readonly auditDeptScopeRepository: Repository<AuditDeptScopeEntity>,
    @InjectEntityManager() private entityManager: EntityManager,
    private readonly paramConfigService: ParamConfigService,
    private readonly qqService: QQService,
    private readonly operationLogService: OperationLogService,
  ) {}

  async findUserById(id: number): Promise<UserEntity | undefined> {
    return this.userRepository
      .createQueryBuilder('user')
      .where({
        id,
        status: UserStatus.Enabled,
      })
      .getOne()
  }

  async findUserByUserName(username: string): Promise<UserEntity | undefined> {
    return this.userRepository
      .createQueryBuilder('user')
      .where({
        username,
        status: UserStatus.Enabled,
      })
      .getOne()
  }

  /**
   * 批量获取用户名（列表展示用，如文件上传人），返回 id → username
   * 不过滤用户状态：已禁用的历史用户仍应展示名字
   */
  async getUsernamesByIds(ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0)
      return new Map()

    const users = await this.userRepository.find({
      where: { id: In([...new Set(ids)]) },
      select: ['id', 'username'],
    })
    return new Map(users.map(user => [user.id, user.username]))
  }

  /**
   * 批量取用户显示名（中文名优先，未设置昵称时回退登录名）。
   * 不过滤用户状态：已禁用的历史用户仍应展示名字。
   */
  async getDisplayNamesByIds(ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0)
      return new Map()

    const users = await this.userRepository.find({
      where: { id: In([...new Set(ids)]) },
      select: ['id', 'username', 'nickname'],
    })
    return new Map(users.map(user => [user.id, user.nickname || user.username]))
  }

  /** 按用户名模糊匹配用户 ID（审核列表按上传人搜索用） */
  async findIdsByUsernameLike(keyword: string): Promise<number[]> {
    const rows = await this.userRepository
      .createQueryBuilder('user')
      .select('user.id', 'id')
      .where('user.username ILIKE :keyword', { keyword: `%${keyword}%` })
      .getRawMany<{ id: number }>()
    return rows.map(row => Number(row.id))
  }

  /** 批量获取用户角色名（多个角色用顿号连接） */
  async getRoleNamesByIds(ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0)
      return new Map()

    const users = await this.userRepository.find({
      where: { id: In([...new Set(ids)]) },
      relations: ['roles'],
    })
    return new Map(
      users.map(user => [user.id, (user.roles ?? []).map(role => role.name).join('、')]),
    )
  }

  /**
   * 获取用户信息
   * @param uid user id
   */
  async getAccountInfo(uid: number): Promise<AccountInfo> {
    const user: UserEntity = await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.roles', 'role')
      .where(`user.id = :uid`, { uid })
      .getOne()

    if (isEmpty(user))
      throw new BusinessException(ErrorEnum.USER_NOT_FOUND)

    delete user?.psalt

    return user
  }

  /**
   * 更新个人信息
   */
  async updateAccountInfo(uid: number, info: AccountUpdateDto): Promise<void> {
    const user = await this.userRepository.findOneBy({ id: uid })
    if (isEmpty(user))
      throw new BusinessException(ErrorEnum.USER_NOT_FOUND)

    const data = {
      ...(info.nickname ? { nickname: info.nickname } : null),
      ...(info.avatar ? { avatar: info.avatar } : null),
      ...(info.email ? { email: info.email } : null),
      ...(info.phone ? { phone: info.phone } : null),
      ...(info.qq ? { qq: info.qq } : null),
      ...(info.remark ? { remark: info.remark } : null),
    }

    if (!info.avatar && info.qq) {
      // 如果qq不等于原qq，则更新qq头像
      if (info.qq !== user.qq)
        data.avatar = await this.qqService.getAvater(info.qq)
    }

    await this.userRepository.update(uid, data)
  }

  /**
   * 更改密码
   */
  async updatePassword(uid: number, dto: PasswordUpdateDto): Promise<void> {
    const user = await this.userRepository.findOneBy({ id: uid })
    if (isEmpty(user))
      throw new BusinessException(ErrorEnum.USER_NOT_FOUND)

    const comparePassword = md5(`${dto.oldPassword}${user.psalt}`)
    // 原密码不一致，不允许更改
    if (user.password !== comparePassword)
      throw new BusinessException(ErrorEnum.PASSWORD_MISMATCH)

    const password = md5(`${dto.newPassword}${user.psalt}`)
    await this.userRepository.update({ id: uid }, { password })
    await this.upgradePasswordV(user.id)
  }

  /**
   * 直接更改密码
   */
  async forceUpdatePassword(uid: number, password: string, operatorId?: number): Promise<void> {
    const user = await this.userRepository.findOneBy({ id: uid })

    const newPassword = md5(`${password}${user.psalt}`)
    await this.userRepository.update({ id: uid }, { password: newPassword })
    await this.upgradePasswordV(user.id)

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      targetUserId: uid,
      module: 'user',
      action: 'update',
      targetType: 'user',
      targetId: String(uid),
      targetName: user.username,
      summary: `修改用户 ${user.username} 的密码`,
    })
  }

  /**
   * 增加系统用户，如果返回false则表示已存在该用户
   */
  async create({
    username,
    password,
    roleIds,
    deptId,
    isAuditor,
    auditDeptIds,
    ...data
  }: UserDto, operatorId?: number): Promise<void> {
    const exists = await this.userRepository.findOneBy({
      username,
    })
    if (!isEmpty(exists))
      throw new BusinessException(ErrorEnum.SYSTEM_USER_EXISTS)

    await this.entityManager.transaction(async (manager) => {
      const salt = randomValue(32)

      if (!password) {
        const initPassword = await this.paramConfigService.findValueByKey(
          SYS_USER_INITPASSWORD,
        )
        password = md5(`${initPassword ?? '123456'}${salt}`)
      }
      else {
        password = md5(`${password ?? '123456'}${salt}`)
      }
      const u = manager.create(UserEntity, {
        username,
        password,
        ...data,
        isAuditor: isAuditor ?? 0,
        psalt: salt,
        roles: await this.roleRepository.findBy({ id: In(roleIds) }),
        dept: await DeptEntity.findOneBy({ id: deptId }),
      })

      const result = await manager.save(u)

      // 保存审计部门范围
      if (isAuditor === 1 && auditDeptIds?.length) {
        const scopes = auditDeptIds.map(deptId => manager.create(AuditDeptScopeEntity, {
          auditorId: result.id,
          deptId,
          status: 1,
        }))
        await manager.save(scopes)
      }

      // 网关联动（Q1 同步建模型账户，异步不阻断；失败落台账可重试）
      this.eventEmitter.emit(UserEvents.created, {
        id: result.id,
        username: result.username,
        nickname: result.nickname,
      })
      return result
    })

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      module: 'user',
      action: 'create',
      targetType: 'user',
      targetName: username,
      summary: `创建用户 ${username}`,
    })
  }

  /**
   * 更新用户信息
   */
  async update(
    id: number,
    { password, deptId, roleIds, status, isAuditor, auditDeptIds, ...data }: UserUpdateDto,
    operatorId?: number,
  ): Promise<void> {
    await this.entityManager.transaction(async (manager) => {
      if (password)
        await this.forceUpdatePassword(id, password)

      await manager.update(UserEntity, id, {
        ...data,
        ...(status !== undefined && { status }),
        ...(isAuditor !== undefined && { isAuditor }),
      })

      const user = await this.userRepository
        .createQueryBuilder('user')
        .leftJoinAndSelect('user.roles', 'roles')
        .leftJoinAndSelect('user.dept', 'dept')
        .where('user.id = :id', { id })
        .getOne()
      if (roleIds) {
        await manager
          .createQueryBuilder()
          .relation(UserEntity, 'roles')
          .of(id)
          .addAndRemove(roleIds, user.roles)
      }
      if (deptId) {
        await manager
          .createQueryBuilder()
          .relation(UserEntity, 'dept')
          .of(id)
          .set(deptId)
      }

      // 更新审计部门范围
      if (isAuditor !== undefined) {
        // 先清除旧范围
        await manager.delete(AuditDeptScopeEntity, { auditorId: id })
        // 如果是审计人员且有部门范围，重新写入
        if (isAuditor === 1 && auditDeptIds?.length) {
          const scopes = auditDeptIds.map(deptId => manager.create(AuditDeptScopeEntity, {
            auditorId: id,
            deptId,
            status: 1,
          }))
          await manager.save(scopes)
        }
      }

      if (status === 0) {
        // 禁用状态
        await this.forbidden(id)
        // 网关联动（I3：账户禁用）
        this.eventEmitter.emit(UserEvents.disabled, id)
      }
      else if (status === 1) {
        // 网关联动（I3：账户启用）
        this.eventEmitter.emit(UserEvents.enabled, id)
      }
    })

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      targetUserId: id,
      module: 'user',
      action: 'update',
      targetType: 'user',
      targetId: String(id),
      summary: `更新用户 ${id}`,
      detail: { status, isAuditor, ...data },
    })
  }

  /**
   * 查找用户信息
   * @param id 用户id
   */
  async info(id: number): Promise<any> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.roles', 'roles')
      .leftJoinAndSelect('user.dept', 'dept')
      .where('user.id = :id', { id })
      .getOne()

    delete user.password
    delete user.psalt

    // 查询审计部门范围
    const scopes = await this.auditDeptScopeRepository.find({
      where: { auditorId: id, status: 1 },
    })
    return { ...user, auditDeptIds: scopes.map(s => s.deptId) }
  }

  /**
   * 根据ID列表删除用户
   */
  async delete(userIds: number[], operatorId?: number): Promise<void | never> {
    const rootUserId = await this.findRootUserId()
    if (userIds.includes(rootUserId))
      throw new BadRequestException('不能删除root用户!')

    await this.userRepository.delete(userIds)
    // 网关联动（清理 new-api 模型账户，异步不阻断）
    userIds.forEach(id => this.eventEmitter.emit(UserEvents.deleted, id))

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      module: 'user',
      action: 'delete',
      targetType: 'user',
      targetId: userIds.join(','),
      summary: `删除用户 ${userIds.join(',')}`,
    })
  }

  /**
   * 查找超管的用户ID
   */
  async findRootUserId(): Promise<number> {
    const user = await this.userRepository.findOneBy({
      roles: { id: ROOT_ROLE_ID },
    })
    return user.id
  }

  /**
   * 查询用户列表
   */
  async list({
    page,
    pageSize,
    username,
    nickname,
    deptId,
    email,
    status,
    field,
    order,
  }: UserQueryDto): Promise<Pagination<UserEntity>> {
    const queryBuilder = this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.dept', 'dept')
      .leftJoinAndSelect('user.roles', 'role')
      // .where('user.id NOT IN (:...ids)', { ids: [rootUserId, uid] })
      .where({
        ...(username ? { username: Like(`%${username}%`) } : null),
        ...(nickname ? { nickname: Like(`%${nickname}%`) } : null),
        ...(email ? { email: Like(`%${email}%`) } : null),
        ...(!isNil(status) ? { status } : null),
      })

    if (deptId)
      queryBuilder.andWhere('dept.id = :deptId', { deptId })

    // 排序：优先使用前端传入的排序字段，默认按 id 降序
    if (field && order)
      queryBuilder.orderBy(`user.${field}`, order)
    else
      queryBuilder.orderBy('user.id', 'DESC')

    return paginate<UserEntity>(queryBuilder, {
      page,
      pageSize,
    })
  }

  /**
   * 禁用用户
   */
  async forbidden(uid: number, accessToken?: string): Promise<void> {
    await this.redis.del(genAuthPVKey(uid))
    await this.redis.del(genAuthTokenKey(uid))
    await this.redis.del(genAuthPermKey(uid))
    if (accessToken) {
      const token = await AccessTokenEntity.findOne({
        where: { value: accessToken },
      })
      this.redis.del(genOnlineUserKey(token.id))
    }
  }

  /**
   * 禁用多个用户
   */
  async multiForbidden(uids: number[]): Promise<void> {
    if (uids) {
      const pvs: string[] = []
      const ts: string[] = []
      const ps: string[] = []
      uids.forEach((uid) => {
        pvs.push(genAuthPVKey(uid))
        ts.push(genAuthTokenKey(uid))
        ps.push(genAuthPermKey(uid))
      })
      await this.redis.del(pvs)
      await this.redis.del(ts)
      await this.redis.del(ps)
    }
  }

  /**
   * 升级用户版本密码
   */
  async upgradePasswordV(id: number): Promise<void> {
    // admin:passwordVersion:${param.id}
    const v = await this.redis.get(genAuthPVKey(id))
    if (!isEmpty(v))
      await this.redis.set(genAuthPVKey(id), Number.parseInt(v) + 1)
  }

  /**
   * 判断用户名是否存在
   */
  async exist(username: string) {
    const user = await this.userRepository.findOneBy({ username })
    if (isNil(user))
      throw new BusinessException(ErrorEnum.SYSTEM_USER_EXISTS)

    return true
  }

  /**
   * 注册
   */
  async register({ username, ...data }: RegisterDto): Promise<void> {
    const exists = await this.userRepository.findOneBy({
      username,
    })
    if (!isEmpty(exists))
      throw new BusinessException(ErrorEnum.SYSTEM_USER_EXISTS)

    await this.entityManager.transaction(async (manager) => {
      const salt = randomValue(32)

      const password = md5(`${data.password ?? 'a123456'}${salt}`)

      const u = manager.create(UserEntity, {
        username,
        password,
        status: 1,
        psalt: salt,
      })

      const user = await manager.save(u)

      // 网关联动（Q1 同步建模型账户，异步不阻断；失败落台账可重试）
      this.eventEmitter.emit(UserEvents.registered, {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
      })
      return user
    })
  }
}
