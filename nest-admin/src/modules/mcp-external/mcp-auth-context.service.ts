import { Injectable } from '@nestjs/common'

import { MenuService } from '~/modules/system/menu/menu.service'
import { RoleService } from '~/modules/system/role/role.service'
import { UserService } from '~/modules/user/user.service'

/** MCP 请求的调用身份：等价于登录态 IAuthUser + 实时菜单权限 */
export interface McpAuthContext {
  user: IAuthUser
  permissions: string[]
  /** 实时角色主键集合（供数据源能力鉴权，D16） */
  roleIds: number[]
}

/**
 * 由 MCP 密钥归属的 uid 还原调用身份。
 *
 * 与 JwtAuthGuard 不同，MCP 请求不经过 JWT 校验，因此这里负责补齐 IAuthUser：
 * roles 取角色标识（role.value），权限取实时菜单权限（不读缓存，撤权后下一次调用即生效）。
 */
@Injectable()
export class McpAuthContextService {
  constructor(
    private readonly userService: UserService,
    private readonly roleService: RoleService,
    private readonly menuService: MenuService,
  ) {}

  /** 用户不存在或已被禁用时返回 null，等同于密钥失效 */
  async resolve(uid: number): Promise<McpAuthContext | null> {
    const entity = await this.userService.findUserById(uid)
    if (!entity)
      return null

    const roleIds = await this.roleService.getRoleIdsByUser(uid)
    const roles = await this.roleService.getRoleValues(roleIds)
    const permissions = await this.menuService.getPermissions(uid)

    return {
      user: {
        uid,
        // 仅 JwtAuthGuard 比对 accessToken 时使用，MCP 链路无意义
        pv: 0,
        roles,
        isAuditor: entity.isAuditor ?? 0,
      },
      permissions,
      roleIds,
    }
  }
}
