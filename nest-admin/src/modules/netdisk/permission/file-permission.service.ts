import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, In, Repository } from 'typeorm'

import { TEAM_FILE_MANAGE_PERMISSION } from '~/constants/oss.constant'
import { MenuEntity } from '~/modules/system/menu/menu.entity'
import { RoleService } from '~/modules/system/role/role.service'

import {
  BatchSaveFilePermissionDto,
  EffectivePermissionItemDto,
  FilePermissionGroupDto,
  FilePermissionItemDto,
  SaveFilePermissionDto,
} from './file-permission.dto'
import { FilePermissionEntity } from './file-permission.entity'

/** 权限位 */
export const FILE_PERMISSION_ACTIONS = ['canRead', 'canUpdate', 'canDelete', 'canMove'] as const
export type FilePermissionAction = (typeof FILE_PERMISSION_ACTIONS)[number]
export { TEAM_FILE_MANAGE_PERMISSION } from '~/constants/oss.constant'

export interface EffectivePermission {
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canMove: boolean
}

@Injectable()
export class FilePermissionService {
  constructor(
    @InjectRepository(FilePermissionEntity)
    private readonly permissionRepository: Repository<FilePermissionEntity>,
    private readonly roleService: RoleService,
  ) {}

  /** 查询某个文件/目录已配置的角色权限（用于配置弹窗回显） */
  async getByPath(path: string, type: string): Promise<FilePermissionItemDto[]> {
    const rows = await this.permissionRepository.find({
      where: { path, type },
      order: { roleId: 'ASC' },
    })
    return rows.map(row => ({
      roleId: row.roleId,
      // 可操作必然包含可查看，回显时统一归一化
      canRead: row.canRead || row.canUpdate || row.canDelete || row.canMove,
      canUpdate: row.canUpdate,
      canDelete: row.canDelete,
      canMove: row.canMove,
    }))
  }

  /**
   * 批量查询多个文件/目录的权限（一次请求完成，避免逐项请求触发限流）
   * 返回顺序与入参 targets 一致
   */
  async getByTargets(targets: { path: string, type: string }[]): Promise<FilePermissionGroupDto[]> {
    if (targets.length === 0)
      return []

    const paths = [...new Set(targets.map(target => target.path))]
    const rows = await this.permissionRepository.find({
      where: { path: In(paths) },
      order: { roleId: 'ASC' },
    })

    return targets.map(target => ({
      path: target.path,
      type: target.type,
      items: rows
        .filter(row => row.path === target.path && row.type === target.type)
        .map(row => ({
          roleId: row.roleId,
          canRead: row.canRead || row.canUpdate || row.canDelete || row.canMove,
          canUpdate: row.canUpdate,
          canDelete: row.canDelete,
          canMove: row.canMove,
        })),
    }))
  }

  /**
   * 批量计算当前用户对一组路径的有效权限（前端按钮显隐用）。
   * 超管与团队文件管理者拥有全路径操作权限；其他用户未配置权限的路径默认拒绝，
   * 只有「祖先目录且其下存在可读配置」时放行查看，作为进入授权目录的入口。
   */
  async getEffectiveForPaths(paths: string[], uid?: number): Promise<EffectivePermissionItemDto[]> {
    const roleIds = uid ? await this.getLimitedRoleIds(uid) : null
    if (roleIds === null || await this.canManageTeamFiles(roleIds)) {
      return paths.map(path => ({
        path,
        canRead: true,
        canUpdate: true,
        canDelete: true,
        canMove: true,
      }))
    }

    const rows = await this.permissionRepository.find()

    return paths.map((path) => {
      const permission = this.resolveEffective(rows, roleIds, path)
      return {
        path,
        canRead: permission.canRead,
        canUpdate: permission.canUpdate,
        canDelete: permission.canDelete,
        canMove: permission.canMove,
      }
    })
  }

  /** 全量保存某个文件/目录的角色权限（先清空再写入） */
  async save(dto: SaveFilePermissionDto): Promise<void> {
    await this.permissionRepository.manager.transaction(async (manager) => {
      await this.replaceTarget(manager, dto, dto.items)
    })
  }

  /**
   * 批量授权：一次事务内覆盖多个文件/目录的权限配置。
   * 每个目标携带各自的完整权限列表，避免不同原始权限被统一覆盖。
   */
  async saveBatch(dto: BatchSaveFilePermissionDto): Promise<void> {
    if (dto.targets.length === 0)
      return

    await this.permissionRepository.manager.transaction(async (manager) => {
      for (const target of dto.targets)
        await this.replaceTarget(manager, target, target.items)
    })
  }

  /** 覆盖单个目标的权限记录（先删后写） */
  private async replaceTarget(
    manager: EntityManager,
    target: { path: string, type: string },
    items: FilePermissionItemDto[],
  ): Promise<void> {
    const validItems = items.filter(
      item => item.canRead || item.canUpdate || item.canDelete || item.canMove,
    )

    await manager.delete(FilePermissionEntity, { path: target.path, type: target.type })

    if (validItems.length === 0)
      return

    const rows = validItems.map(item => manager.create(FilePermissionEntity, {
      path: target.path,
      type: target.type,
      roleId: item.roleId,
      // 可操作必然包含可查看：保存时自动补上，避免出现「能操作但看不到」
      canRead: item.canRead || item.canUpdate || item.canDelete || item.canMove,
      canUpdate: item.canUpdate,
      canDelete: item.canDelete,
      canMove: item.canMove,
    }))
    await manager.save(rows)
  }

  /** 获取当前用户的角色ID，超管返回 null 表示不受限 */
  async getLimitedRoleIds(uid: number): Promise<number[] | null> {
    const roleIds = await this.roleService.getRoleIdsByUser(uid)
    if (this.roleService.hasAdminRole(roleIds))
      return null
    return roleIds
  }

  /** 根目录管理是文件数据权限，不改变用户角色或工作流中的超管判定。 */
  private async canManageTeamFiles(roleIds: number[]): Promise<boolean> {
    if (roleIds.length === 0)
      return false
    return this.permissionRepository.manager.getRepository(MenuEntity)
      .createQueryBuilder('menu')
      .innerJoin('menu.roles', 'role')
      .where('role.id IN (:...roleIds)', { roleIds })
      .andWhere('role.status = 1')
      .andWhere('menu.type = 2 AND menu.status = 1')
      .andWhere('menu.permission = :permission', { permission: TEAM_FILE_MANAGE_PERMISSION })
      .getExists()
  }

  private fullPermission(): EffectivePermission {
    return { canRead: true, canUpdate: true, canDelete: true, canMove: true }
  }

  /**
   * 计算某路径对指定角色的有效权限。
   * 返回 null 表示该路径链上没有任何配置；调用方需要配合 resolveEffective 得到最终结果。
   * 团队文件管理权限优先；其他角色从文件自身向上找，命中最近一层配置即以该层为准。
   */
  async resolvePermission(roleIds: number[], path: string): Promise<EffectivePermission | null> {
    if (await this.canManageTeamFiles(roleIds))
      return this.fullPermission()
    const chain = this.buildPathChain(path)
    const rows = await this.permissionRepository.find({ where: { path: In(chain) } })
    return this.pickEffective(rows, roleIds, path)
  }

  /**
   * 判断是否具备某个操作权限。
   * 默认拒绝：只有显式配置过的路径才放行；祖先目录在有可读后代时仅放行 canRead。
   */
  async checkAction(roleIds: number[], path: string, action: FilePermissionAction): Promise<boolean> {
    if (await this.canManageTeamFiles(roleIds))
      return true
    const rows = await this.permissionRepository.find()
    const permission = this.resolveEffective(rows, roleIds, path)
    return permission[action]
  }

  /**
   * 批量过滤出「可查看」的项，避免逐条查询。
   * 默认拒绝：未配置权限的文件/目录不出现在列表里；
   * 但如果某个目录下存在该角色可读的配置，目录本身会保留，作为进入授权目录的入口。
   */
  async filterReadable<T>(items: T[], roleIds: number[], getPath: (item: T) => string): Promise<T[]> {
    if (items.length === 0)
      return items

    if (await this.canManageTeamFiles(roleIds))
      return items

    const rows = await this.permissionRepository.find()
    if (rows.length === 0)
      return []

    return items.filter((item) => {
      const permission = this.resolveEffective(rows, roleIds, getPath(item))
      return permission.canRead
    })
  }

  /** 删除文件/目录后清理其权限记录 */
  async removeByPaths(paths: string[]): Promise<void> {
    if (paths.length === 0)
      return
    await this.permissionRepository.delete({ path: In(paths) })
  }

  /** 删除目录后清理其下所有权限记录 */
  async removeByPrefix(prefix: string): Promise<void> {
    await this.permissionRepository
      .createQueryBuilder()
      .delete()
      .where('path LIKE :like', { like: `${prefix}%` })
      .execute()
  }

  /** 文件/目录被重命名或移动时同步权限记录 */
  async renamePath(oldPath: string, newPath: string): Promise<void> {
    if (oldPath === newPath)
      return
    await this.permissionRepository.update({ path: oldPath }, { path: newPath })
  }

  /** 目录整体移动时同步其下所有权限记录 */
  async renamePathPrefix(oldPrefix: string, newPrefix: string): Promise<void> {
    if (oldPrefix === newPrefix)
      return
    await this.permissionRepository
      .createQueryBuilder()
      .update(FilePermissionEntity)
      .set({ path: () => `REPLACE(path, :oldPrefix, :newPrefix)` })
      .setParameters({ oldPrefix, newPrefix })
      .where('path LIKE :like', { like: `${oldPrefix}%` })
      .execute()
  }

  /**
   * 生成由具体到宽泛的路径链，例如 a/b/c.txt -> [a/b/c.txt, a/b/, a/, ""]
   */
  private buildPathChain(path: string): string[] {
    const chain: string[] = [path]
    let current = path.endsWith('/') ? path.slice(0, -1) : path
    let index = current.lastIndexOf('/')
    while (index >= 0) {
      current = current.slice(0, index)
      chain.push(`${current}/`)
      index = current.lastIndexOf('/')
    }
    if (!chain.includes(''))
      chain.push('')
    return [...new Set(chain)]
  }

  /** 就近覆盖：链上第一个有配置的层级生效，该层内多角色取并集 */
  private pickEffective(
    rows: FilePermissionEntity[],
    roleIds: number[],
    path: string,
  ): EffectivePermission | null {
    if (rows.length === 0)
      return null

    for (const candidate of this.buildPathChain(path)) {
      const levelRows = rows.filter(row => row.path === candidate)
      if (levelRows.length === 0)
        continue

      const mine = levelRows.filter(row => roleIds.includes(row.roleId))
      const canUpdate = mine.some(row => row.canUpdate)
      const canDelete = mine.some(row => row.canDelete)
      const canMove = mine.some(row => row.canMove)
      return {
        // 可操作必然包含可查看：兼容历史数据里「只勾管理、未勾查看」的配置
        canRead: mine.some(row => row.canRead) || canUpdate || canDelete || canMove,
        canUpdate,
        canDelete,
        canMove,
      }
    }
    return null
  }

  /** 根路径与以 / 结尾的路径视为目录 */
  private isDirPath(path: string): boolean {
    return path === '' || path.endsWith('/')
  }

  /** 该角色是否在 path 之下配置过可读权限（仅用于放行祖先目录作为入口） */
  private hasReadableDescendant(
    rows: FilePermissionEntity[],
    roleIds: number[],
    path: string,
  ): boolean {
    if (!this.isDirPath(path))
      return false
    return rows.some(row =>
      roleIds.includes(row.roleId)
      && (row.canRead || row.canUpdate || row.canDelete || row.canMove)
      && row.path !== path
      && row.path.startsWith(path),
    )
  }

  /**
   * 计算最终有效权限：默认拒绝。
   * - 路径链上有配置：按「就近覆盖」结果
   * - 链上无配置：目录若存在可读后代，仅放行 canRead 作为入口，其余动作一律拒绝
   */
  private resolveEffective(
    rows: FilePermissionEntity[],
    roleIds: number[],
    path: string,
  ): EffectivePermission {
    const permission = this.pickEffective(rows, roleIds, path)
    if (permission)
      return permission
    return {
      canRead: this.hasReadableDescendant(rows, roleIds, path),
      canUpdate: false,
      canDelete: false,
      canMove: false,
    }
  }
}
