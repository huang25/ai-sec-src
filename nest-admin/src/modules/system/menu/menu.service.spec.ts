import { MenuService } from './menu.service'

function fixture(options: { manage?: boolean, disabledRole?: boolean, staleOverview?: boolean, admin?: boolean } = {}) {
  const directory = { id: 10, parentId: null, name: '文件中心', path: 'netdisk', type: 0, status: 1, orderNo: 1 }
  const overview = { id: 12, parentId: 10, name: '团队概览', path: '/netdisk/overview', component: 'netdisk/overview', type: 1, status: 1, orderNo: 3, permission: 'netdisk:overview:desc' }
  const assigned = [directory, ...(options.staleOverview ? [overview] : []), ...(options.manage
    ? [{
        id: 13,
        parentId: 11,
        type: 2,
        status: 1,
        permission: 'netdisk:manage:all',
        roles: [{ status: options.disabledRole ? 0 : 1 }],
      }]
    : [])]
  const query = { innerJoinAndSelect: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue(assigned) }
  const menus = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
    find: jest.fn().mockResolvedValue([directory, overview]),
    findOneBy: jest.fn(async where => where.path === '/netdisk/overview' ? overview : directory),
  }
  const roles = { getRoleIdsByUser: jest.fn().mockResolvedValue([options.admin ? 1 : 2]), hasAdminRole: jest.fn().mockReturnValue(!!options.admin) }
  return { service: new MenuService({} as any, menus as any, roles as any, {} as any), menus }
}

describe('team overview linked navigation', () => {
  it('adds the overview and its parent without independent menu grants', async () => {
    const { service } = fixture({ manage: true })
    const routes = await service.getMenus(20)
    expect(routes[0].children).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/netdisk/overview' })]))
  })

  it.each([{}, { manage: true, disabledRole: true }])('does not expose stale overview grants without active management: %j', async (options) => {
    const { service, menus } = fixture({ ...options, staleOverview: true })
    const routes = await service.getMenus(20)
    expect(routes[0].children ?? []).toHaveLength(0)
    expect(menus.findOneBy).not.toHaveBeenCalled()
    expect(await service.getPermissions(20)).not.toContain('netdisk:manage:all')
    expect(await service.getPermissions(20)).not.toContain('netdisk:overview:desc')
  })

  it('keeps management under its original single permission code', async () => {
    const { service } = fixture({ manage: true })
    expect(await service.getPermissions(20)).toEqual(['netdisk:manage:all'])
  })

  it('preserves superadmin overview navigation', async () => {
    const { service } = fixture({ admin: true })
    expect((await service.getMenus(1))[0].children).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/netdisk/overview' })]))
  })
})
