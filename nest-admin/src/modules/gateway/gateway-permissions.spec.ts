import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Roles } from '~/modules/auth/auth.constant'
import { RbacGuard } from '~/modules/auth/guards/rbac.guard'

import { ChannelController } from './channel/channel.controller'
import { GrantController } from './grant/grant.controller'
import { ModelController } from './model/model.controller'

jest.mock('~/modules/auth/auth.service', () => ({ AuthService: class {} }))
jest.mock('./channel/channel.service', () => ({ ChannelService: class {} }))
jest.mock('./model/model.service', () => ({ ModelService: class {} }))
jest.mock('./grant/grant.service', () => ({
  GrantService: class {},
  GwGrantSubjectType: { USER: 'USER', ROLE: 'ROLE' },
}))

describe('gateway action permissions', () => {
  async function allowed(controller: any, handler: string, permissions: string[], roles: string[] = [], loggedIn = true) {
    const auth = {
      getPermissionsCache: jest.fn().mockResolvedValue(permissions),
      getPermissions: jest.fn().mockResolvedValue(permissions),
    }
    const context = {
      getHandler: () => controller.prototype[handler],
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user: loggedIn ? { uid: 10, roles } : undefined }) }),
    } as unknown as ExecutionContext
    return new RbacGuard(new Reflector(), auth as any).canActivate(context)
  }

  describe.each(['probeModels', 'testRemote'])('draft channel %s', (handler) => {
    it.each(['gw:channel:create', 'gw:channel:edit'])('allows %s independently', async (permission) => {
      await expect(allowed(ChannelController, handler, [permission])).resolves.toBe(true)
    })
    it.each([[], ['gw:channel:view'], ['grant:manage']])('rejects unrelated permissions %j', async (...permissions) => {
      await expect(allowed(ChannelController, handler, permissions as string[])).rejects.toThrow()
    })
    it('requires login and supports super admin', async () => {
      await expect(allowed(ChannelController, handler, [], [], false)).rejects.toThrow()
      await expect(allowed(ChannelController, handler, [], [Roles.ADMIN])).resolves.toBe(true)
    })
  })

  it('create permission does not grant editing, deep testing, toggling or deleting saved channels', async () => {
    for (const handler of ['update', 'deepTest', 'toggle', 'remove'])
      await expect(allowed(ChannelController, handler, ['gw:channel:create'])).rejects.toThrow()
  })

  it('model options depend on grant permissions, independently of model directory access', async () => {
    await expect(allowed(GrantController, 'models', ['grant:manage'])).resolves.toBe(true)
    await expect(allowed(GrantController, 'models', ['gw:model:view'])).rejects.toThrow()
    await expect(allowed(GrantController, 'models', ['grant:view'])).resolves.toBe(true)
    await expect(allowed(GrantController, 'models', [], [], false)).rejects.toThrow()
    await expect(allowed(GrantController, 'models', [], [Roles.ADMIN])).resolves.toBe(true)
  })

  it.each(['gw:model:mine', 'gw:conv:view'])('allows self model options with %s', async (permission) => {
    await expect(allowed(ModelController, 'listMine', [permission])).resolves.toBe(true)
    await expect(allowed(ModelController, 'list', [permission])).rejects.toThrow()
    await expect(allowed(ModelController, 'updatePrice', [permission])).rejects.toThrow()
  })

  it('self model options require a relevant permission, with admin bypass', async () => {
    await expect(allowed(ModelController, 'listMine', [])).rejects.toThrow()
    await expect(allowed(ModelController, 'listMine', ['gw:model:view'])).rejects.toThrow()
    await expect(allowed(ModelController, 'listMine', [], [Roles.ADMIN])).resolves.toBe(true)
    await expect(allowed(ModelController, 'listMine', ['gw:model:mine'], [], false)).rejects.toThrow()
  })
})
