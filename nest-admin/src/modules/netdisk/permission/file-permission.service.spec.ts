import { FilePermissionService, TEAM_FILE_MANAGE_PERMISSION } from './file-permission.service'

function fixture() {
  const grant = { enabled: false }
  const query = {
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getExists: jest.fn(async () => grant.enabled),
  }
  const rows = [{ path: 'restricted/', roleId: 9, canRead: true, canUpdate: false, canDelete: false, canMove: false }]
  const repository = {
    find: jest.fn(async () => rows),
    manager: { getRepository: jest.fn(() => ({ createQueryBuilder: () => query })) },
  }
  const roles = {
    getRoleIdsByUser: jest.fn().mockResolvedValue([2]),
    hasAdminRole: jest.fn((ids: number[]) => ids.includes(1)),
  }
  const service = new FilePermissionService(repository as any, roles as any)
  return { service, grant, query, repository }
}

describe('team file root management permission', () => {
  const full = { canRead: true, canUpdate: true, canDelete: true, canMove: true }

  it('grants root, new directories and existing restricted descendants without individual ACL rows', async () => {
    const { service, grant, repository, query } = fixture()
    grant.enabled = true
    const paths = ['', 'new-folder/', 'new-folder/file.txt', 'restricted/file.txt']
    expect(await service.getEffectiveForPaths(paths, 42)).toEqual(paths.map(path => ({ path, ...full })))
    expect(await service.resolvePermission([2], 'restricted/file.txt')).toEqual(full)
    for (const action of ['canRead', 'canUpdate', 'canDelete', 'canMove'] as const)
      expect(await service.checkAction([2], 'new-folder/file.txt', action)).toBe(true)
    const files = [{ path: 'new-folder/' }, { path: 'restricted/file.txt' }]
    expect(await service.filterReadable(files, [2], file => file.path)).toEqual(files)
    expect(repository.find).not.toHaveBeenCalled()
    expect(query.andWhere).toHaveBeenCalledWith('role.status = 1')
    expect(query.andWhere).toHaveBeenCalledWith('menu.type = 2 AND menu.status = 1')
    expect(query.andWhere).toHaveBeenCalledWith('menu.permission = :permission', { permission: TEAM_FILE_MANAGE_PERMISSION })
  })

  it('keeps default deny for ordinary users, including newly created folders', async () => {
    const { service } = fixture()
    expect(await service.checkAction([2], '', 'canUpdate')).toBe(false)
    expect(await service.checkAction([2], 'new-folder/file.txt', 'canDelete')).toBe(false)
    expect(await service.resolvePermission([2], 'new-folder/')).toBeNull()
    expect(await service.filterReadable(['new-folder/'], [2], path => path)).toEqual([])
  })

  it('preserves per-directory ACL grants for users without root management', async () => {
    const { service } = fixture()
    expect(await service.checkAction([9], 'restricted/file.txt', 'canRead')).toBe(true)
    expect(await service.checkAction([9], 'restricted/file.txt', 'canDelete')).toBe(false)
    expect(await service.checkAction([9], '', 'canRead')).toBe(true)
    expect(await service.checkAction([9], '', 'canUpdate')).toBe(false)
  })

  it('applies revocation immediately and does not cache root management grants', async () => {
    const { service, grant } = fixture()
    grant.enabled = true
    expect(await service.checkAction([2], 'new-folder/', 'canUpdate')).toBe(true)
    grant.enabled = false
    expect(await service.checkAction([2], 'new-folder/', 'canUpdate')).toBe(false)
  })

  it('never promotes a team file manager to superadmin for other callers', async () => {
    const { service, grant } = fixture()
    grant.enabled = true
    expect(await service.getLimitedRoleIds(42)).toEqual([2])
  })

  it('does not query root grants for a user with no roles', async () => {
    const { service, query } = fixture()
    expect(await service.checkAction([], '', 'canUpdate')).toBe(false)
    expect(query.getExists).not.toHaveBeenCalled()
  })
})
