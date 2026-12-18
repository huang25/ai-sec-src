import { useRouter } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { message } from 'ant-design-vue'
import type { PermissionType } from '@/permission/permCode'
import { useUserStore } from '@/store/modules/user'
import { useGatewayPermissions } from './useGatewayPermissions'

function hasVisibleMenu(menus: RouteRecordRaw[], target: string, parent = ''): boolean {
  return menus.some(menu => {
    const path = menu.path.startsWith('/') ? menu.path : `${parent}/${menu.path}`.replace(/\/+/g, '/')
    return !menu.meta?.hideInMenu && (path === target || hasVisibleMenu(menu.children ?? [], target, path))
  })
}

/** 纯导航入口复用目标菜单和查看权限，不另建来源页按钮权限。 */
export function useGatewayPageNavigation() {
  const router = useRouter()
  const userStore = useUserStore()
  const { can, isSuperAdmin } = useGatewayPermissions()
  const canAccessPage = (path: string, permission: PermissionType) => isSuperAdmin.value
    || (can(permission) && hasVisibleMenu(userStore.menus, path))

  function openPage(path: string, permission: PermissionType, query: Record<string, string> = {}, newTab = false) {
    if (!canAccessPage(path, permission)) return
    const target = router.getRoutes().find(route => route.path === path || route.name === path)
    if (!target) {
      message.info('未找到目标菜单，请联系管理员检查菜单配置')
      return
    }
    const location = { path: target.path, query }
    if (newTab) window.open(router.resolve(location).href, '_blank', 'noopener,noreferrer')
    else return router.push(location)
  }

  return { canAccessPage, openPage }
}
