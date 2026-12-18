import { Reflector } from '@nestjs/core'

import { TEAM_FILE_MANAGE_PERMISSION } from '~/constants/oss.constant'
import { PERMISSION_KEY } from '~/modules/auth/auth.constant'
import { RbacGuard } from '~/modules/auth/guards/rbac.guard'
import { NetDiskOverviewController } from './overview.controller'

describe('team overview permissions', () => {
  it.each(['space', 'behavior', 'viewTrend', 'fileRanking', 'memberStats', 'typeStats', 'operations'] as const)('requires team file management for %s', (method) => {
    expect(new Reflector().getAllAndOverride(PERMISSION_KEY, [NetDiskOverviewController.prototype[method], NetDiskOverviewController])).toBe(TEAM_FILE_MANAGE_PERMISSION)
  })

  it.each([
    ['team-manager', ['netdisk:manage:all'], true],
    ['ordinary', ['netdisk:overview:desc', 'system:log:operation:list'], false],
    ['admin', [], true],
  ] as const)('enforces overview access for %s without system log privileges', async (role, permissions, allowed) => {
    const guard = new RbacGuard(new Reflector(), { getPermissionsCache: jest.fn().mockResolvedValue(permissions) } as any)
    const context = {
      getHandler: () => NetDiskOverviewController.prototype.operations,
      getClass: () => NetDiskOverviewController,
      switchToHttp: () => ({ getRequest: () => ({ user: { uid: 20, roles: [role] } }) }),
    } as any
    if (allowed)
      await expect(guard.canActivate(context)).resolves.toBe(true)
    else
      await expect(guard.canActivate(context)).rejects.toThrow()
  })
})
