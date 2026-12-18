import { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Roles } from '~/modules/auth/auth.constant'

import { RbacGuard } from '~/modules/auth/guards/rbac.guard'
import { KeyAdminController, KeyController } from './key.controller'

import 'reflect-metadata'

jest.mock('./key.service', () => ({ GwKeyService: class {} }))
jest.mock('~/modules/auth/auth.service', () => ({ AuthService: class {} }))

describe('api key tab permissions', () => {
  const scenarios = [
    { label: 'no permission', permissions: [], roles: [], self: false, admin: false },
    { label: 'personal only', permissions: ['key:view'], roles: [], self: true, admin: false },
    { label: 'create only', permissions: ['key:create'], roles: [], self: false, admin: false },
    { label: 'personal and create', permissions: ['key:view', 'key:create'], roles: [], self: true, admin: false },
    { label: 'management only', permissions: ['key:manage'], roles: [], self: false, admin: true },
    { label: 'both tabs', permissions: ['key:view', 'key:manage'], roles: [], self: true, admin: true },
    { label: 'super admin', permissions: [], roles: [Roles.ADMIN], self: true, admin: true },
  ]

  describe.each(scenarios)('$label', ({ permissions, roles, self, admin }) => {
    for (const [controller, allowed] of [[KeyController, self], [KeyAdminController, admin]] as const) {
      const handlers = Object.getOwnPropertyNames(controller.prototype).filter(name => name !== 'constructor')
      it.each(handlers)(`${controller.name}.%s enforces its tab permission`, async (name) => {
        const authService: any = {
          getPermissionsCache: jest.fn().mockResolvedValue(permissions),
          getPermissions: jest.fn().mockResolvedValue(permissions),
        }
        const guard = new RbacGuard(new Reflector(), authService)
        const context = {
          getHandler: () => controller.prototype[name],
          getClass: () => controller,
          switchToHttp: () => ({ getRequest: () => ({ user: { uid: 7, roles } }) }),
        } as unknown as ExecutionContext

        const permitted = controller === KeyController && name === 'create'
          ? roles.includes(Roles.ADMIN) || (permissions.includes('key:view') && permissions.includes('key:create'))
          : allowed
        if (permitted)
          await expect(guard.canActivate(context)).resolves.toBe(true)
        else
          await expect(guard.canActivate(context)).rejects.toThrow()
      })
    }
  })
})
