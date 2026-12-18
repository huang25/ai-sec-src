import { RoleService } from './role.service'

describe('role assignment of linked overview', () => {
  const assigned = [{ id: 1, type: 1, path: '/netdisk/overview' }, { id: 2, type: 1, component: 'netdisk/overview' }, { id: 3, type: 2, permission: 'netdisk:manage:all' }, { id: 4, type: 1, path: '/netdisk/review' }]

  function fixture() {
    const role = { id: 2, menus: [] }
    const roles = { save: jest.fn().mockResolvedValue({ id: 2 }), update: jest.fn(), findOne: jest.fn().mockResolvedValue(role) }
    const menus = { findBy: jest.fn(async where => assigned.filter(menu => where.id.value.includes(menu.id))) }
    const manager = { save: jest.fn() }
    const transaction = { transaction: jest.fn(async action => action(manager)) }
    const service = new RoleService(roles as any, menus as any, transaction as any, { create: jest.fn() } as any)
    return { service, roles, role, manager }
  }

  it('filters direct and legacy overview menu assignments when creating a role', async () => {
    const { service, roles } = fixture()
    await service.create({ name: '测试角色', value: 'test', menuIds: [1, 2, 3, 4] } as any)
    expect(roles.save).toHaveBeenCalledWith(expect.objectContaining({ menus: assigned.slice(2) }))
  })

  it('filters overview grants on update without adding file management', async () => {
    const { service, manager, role } = fixture()
    await service.update(2, { menuIds: [1, 2, 4] } as any)
    expect(role.menus).toEqual([assigned[3]])
    expect(manager.save).toHaveBeenCalledWith(role)
    await service.update(2, { menuIds: [] } as any)
    expect(role.menus).toEqual([])
  })
})
