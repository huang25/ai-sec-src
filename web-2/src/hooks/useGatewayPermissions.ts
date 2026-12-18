import { computed } from 'vue'
import { hasPermission } from '@/permission'
import type { PermissionType } from '@/permission/permCode'
import { useUserStore } from '@/store/modules/user'

/** 网关页面与后端 RbacGuard 使用相同的超管判定；权限刷新后实时生效。 */
export function useGatewayPermissions() {
  const userStore = useUserStore()
  const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
  const can = (permission: PermissionType) => isSuperAdmin.value || hasPermission(permission)
  return { can, isSuperAdmin }
}
