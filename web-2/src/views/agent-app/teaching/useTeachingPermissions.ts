import { computed } from 'vue'
import { useUserStore } from '@/store/modules/user'

/** Menu, buttons and APIs share the same role permissions. */
export function useTeachingPermissions() {
  const user = useUserStore()
  const has = (action: string) => !!user.userInfo?.roles?.some(role => role.value === 'admin')
    || user.perms.includes(`agent-app:teaching:${action}`)
  const canManage = computed(() => has('manage'))
  const canView = computed(() => has('list') || canManage.value)
  const allowed = (action: string) => computed(() => canView.value && (has(action) || canManage.value))
  return {
    canView, canManage, canEvaluate: computed(() => canManage.value || (canView.value && has('evaluate'))),
    canEdit: allowed('edit'), canDelete: allowed('delete'), canSubmit: allowed('submit'), canExport: allowed('export'),
    canRule: computed(() => canView.value && has('rule')), canLog: allowed('log'),
    canResume: allowed('evaluate'),
  }
}
