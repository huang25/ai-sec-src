import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ErrorEnum } from '~/constants/error-code.constant'
import { Roles } from '~/modules/auth/auth.constant'
import { RbacGuard } from '~/modules/auth/guards/rbac.guard'

import { GatewayAuditController } from './gateway-audit.controller'

jest.mock('~/modules/auth/auth.service', () => ({ AuthService: class {} }))

jest.mock('~/modules/auth/auth.service', () => ({ AuthService: class {} }))

describe('gatewayAuditController access', () => {
  const service = { list: jest.fn(), export: jest.fn(), detail: jest.fn() }
  const controller = new GatewayAuditController(service as any)
  const auth = { getPermissionsCache: jest.fn(), getPermissions: jest.fn() }
  const guard = new RbacGuard(new Reflector(), auth as any)
  const endpoints = ['list', 'export', 'detail'] as const
  type Endpoint = typeof endpoints[number]
  interface User { uid: number, roles: string[] }

  // Run the real permission guard against each controller handler's decorators.
  async function invoke(endpoint: Endpoint, user?: User) {
    const context = {
      getHandler: () => controller[endpoint],
      getClass: () => GatewayAuditController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext
    await guard.canActivate(context)
    if (endpoint === 'detail')
      return controller.detail(12)
    if (endpoint === 'export')
      return controller.export({ target_user_id: 9 })
    return controller.list({ category: 'quota' })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    auth.getPermissionsCache.mockResolvedValue([])
    auth.getPermissions.mockResolvedValue([])
  })

  it.each(endpoints)('allows an authorized non-admin to access %s', async (endpoint) => {
    auth.getPermissionsCache.mockResolvedValue(['gw:audit:view'])
    await invoke(endpoint, { uid: 9, roles: ['auditor'] })
    expect(service[endpoint]).toHaveBeenCalledWith(endpoint === 'detail'
      ? 12
      : endpoint === 'export' ? { target_user_id: 9 } : { category: 'quota' })
  })

  it.each(endpoints)('denies %s without the audit permission', async (endpoint) => {
    auth.getPermissionsCache.mockResolvedValue(['gw:conv:view'])
    await expect(invoke(endpoint, { uid: 9, roles: ['auditor'] }))
      .rejects
      .toThrow(ErrorEnum.NO_PERMISSION.split(':')[1])
    expect(service[endpoint]).not.toHaveBeenCalled()
  })

  it.each(endpoints)('allows super admin to access %s without explicit permissions', async (endpoint) => {
    await invoke(endpoint, { uid: 1, roles: [Roles.ADMIN] })
    expect(service[endpoint]).toHaveBeenCalledTimes(1)
    expect(auth.getPermissionsCache).not.toHaveBeenCalled()
  })

  it.each(endpoints)('denies anonymous access to %s', async (endpoint) => {
    await expect(invoke(endpoint)).rejects.toThrow(ErrorEnum.INVALID_LOGIN.split(':')[1])
    expect(service[endpoint]).not.toHaveBeenCalled()
  })

  it('loads role permissions when the cache is empty', async () => {
    auth.getPermissionsCache.mockResolvedValue(null)
    auth.getPermissions.mockResolvedValue(['gw:audit:view'])
    await invoke('list', { uid: 9, roles: ['auditor'] })
    expect(auth.getPermissions).toHaveBeenCalledWith(9)
    expect(service.list).toHaveBeenCalledWith({ category: 'quota' })
  })
})
