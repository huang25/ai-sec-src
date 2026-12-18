import { definePermission } from '~/modules/auth/decorators/permission.decorator'

/** 页面仅查看本人提交；管理按钮授予全量记录及审核操作。 */
export const reviewPermissions = definePermission('netdisk:review', {
  LIST: 'list',
  MANAGE: 'manage',
} as const)
