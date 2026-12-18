import { computed } from 'vue'
import { useGatewayPageNavigation } from './useGatewayPageNavigation'
import { useGatewayPermissions } from './useGatewayPermissions'

const LOG_PATH = '/gateway/conversation-log'

/** 所有调用日志入口共用菜单授权检查，点击时再次检查以应对权限刷新。 */
export function useConversationLogNavigation() {
  const { canAccessPage, openPage } = useGatewayPageNavigation()
  const { can } = useGatewayPermissions()
  const canViewCallLogs = computed(() => canAccessPage(LOG_PATH, 'gw:conv:view'))
  const canViewOrganizationCallLogs = computed(() => canViewCallLogs.value && can('gw:conv:manage'))

  function openCallLogs(query: Record<string, string>, newTab = false) {
    if (!canViewCallLogs.value) return
    // 不能把组织/员工日志入口静默降级为本人查询。
    if ((query.scope === 'org' || (query.platform_user_id && query.scope !== 'self'))
      && !canViewOrganizationCallLogs.value) return
    return openPage(LOG_PATH, 'gw:conv:view', query, newTab)
  }

  return { canViewCallLogs, canViewOrganizationCallLogs, openCallLogs }
}
