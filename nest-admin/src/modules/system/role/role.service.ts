import { Injectable } from '@nestjs/common'
import { InjectEntityManager, InjectRepository } from '@nestjs/typeorm'
import { isEmpty, isNil } from 'lodash'
import { EntityManager, In, Like, Repository } from 'typeorm'

import { PagerDto } from '~/common/dto/pager.dto'
import { ROOT_ROLE_ID } from '~/constants/system.constant'
import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { MenuEntity } from '~/modules/system/menu/menu.entity'
import { isTeamOverviewMenu } from '~/modules/system/menu/team-overview.policy'
import { RoleEntity } from '~/modules/system/role/role.entity'

import { RoleDto, RoleQueryDto, RoleUpdateDto } from './role.dto'

@Injectable()
export class RoleService {
  constructor(
    @InjectRepository(RoleEntity)
    private roleRepository: Repository<RoleEntity>,
    @InjectRepository(MenuEntity)
    private menuRepository: Repository<MenuEntity>,
    @InjectEntityManager() private entityManager: EntityManager,
    private readonly operationLogService: OperationLogService,
  ) {}

  /**
   * 列举所有角色：除去超级管理员
   */
  async findAll({
    page,
    pageSize,
  }: PagerDto): Promise<Pagination<RoleEntity>> {
    return paginate(this.roleRepository, { page, pageSize })
  }

  /**
   * 查询角色列表
   */
  async list({
    page,
    pageSize,
    name,
    value,
    remark,
    status,
  }: RoleQueryDto): Promise<Pagination<RoleEntity>> {
    const queryBuilder = await this.roleRepository
      .createQueryBuilder('role')
      .where({
        ...(name ? { name: Like(`%${name}%`) } : null),
        ...(value ? { value: Like(`%${value}%`) } : null),
        ...(remark ? { remark: Like(`%${remark}%`) } : null),
        ...(!isNil(status) ? { status } : null),
      })

    return paginate<RoleEntity>(queryBuilder, {
      page,
      pageSize,
    })
  }

  /**
   * 根据角色获取角色信息
   */
  async info(id: number) {
    const info = await this.roleRepository
      .createQueryBuilder('role')
      .where({
        id,
      })
      .getOne()

    const menus = await this.menuRepository.find({
      where: { roles: { id } },
      select: ['id'],
    })

    return { ...info, menuIds: menus.map(m => m.id) }
  }

  async delete(id: number, operatorId?: number): Promise<void> {
    if (id === ROOT_ROLE_ID)
      throw new Error('不能删除超级管理员')
    await this.roleRepository.delete(id)

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      module: 'role',
      action: 'delete',
      targetType: 'role',
      targetId: String(id),
      summary: `删除角色 ${id}`,
    })
  }

  /**
   * 增加角色
   */
  async create({ menuIds, ...data }: RoleDto, operatorId?: number): Promise<{ roleId: number }> {
    const role = await this.roleRepository.save({
      ...data,
      menus: await this.getAssignableMenus(menuIds),
    })

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      module: 'role',
      action: 'create',
      targetType: 'role',
      targetId: String(role.id),
      targetName: data.name,
      summary: `创建角色 ${data.name}`,
    })

    return { roleId: role.id }
  }

  /**
   * 更新角色信息
   * 如果传入的menuIds为空，则清空sys_role_menus表中存有的关联数据，参考新增
   */
  async update(id, { menuIds, ...data }: RoleUpdateDto, operatorId?: number): Promise<void> {
    await this.roleRepository.update(id, data)
    await this.entityManager.transaction(async (manager) => {
      const role = await this.roleRepository.findOne({ where: { id } })
      role.menus = await this.getAssignableMenus(menuIds)
      await manager.save(role)
    })

    await this.operationLogService.create({
      operatorId: operatorId ?? 0,
      module: 'role',
      action: 'update',
      targetType: 'role',
      targetId: String(id),
      targetName: data.name,
      summary: `更新角色 ${data.name ?? id}`,
    })
  }

  /** 关联菜单由运行时权限推导，拒绝旧页面或直接请求将其独立赋权。 */
  private async getAssignableMenus(menuIds?: number[]): Promise<MenuEntity[]> {
    if (!menuIds?.length)
      return []
    const menus = await this.menuRepository.findBy({ id: In(menuIds) })
    return menus.filter(menu => !isTeamOverviewMenu(menu))
  }

  /**
   * 根据用户id查找角色信息
   */
  async getRoleIdsByUser(id: number): Promise<number[]> {
    const roles = await this.roleRepository.find({
      where: {
        users: { id },
      },
    })

    if (!isEmpty(roles))
      return roles.map(r => r.id)

    return []
  }

  async getRoleValues(ids: number[]): Promise<string[]> {
    return (
      await this.roleRepository.findBy({
        id: In(ids),
      })
    ).map(r => r.value)
  }

  async isAdminRoleByUser(uid: number): Promise<boolean> {
    const roles = await this.roleRepository.find({
      where: {
        users: { id: uid },
      },
    })

    if (!isEmpty(roles)) {
      return roles.some(
        r => r.id === ROOT_ROLE_ID,
      )
    }
    return false
  }

  hasAdminRole(rids: number[]): boolean {
    return rids.includes(ROOT_ROLE_ID)
  }

  /**
   * 根据角色ID查找是否有关联用户
   */
  async checkUserByRoleId(id: number): Promise<boolean> {
    return this.roleRepository.exist({
      where: {
        users: {
          roles: { id },
        },
      },
    })
  }
}
