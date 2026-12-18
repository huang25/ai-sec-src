import { NetDiskManageService } from './manage.service'

function fixture() {
  const minio = { removeMany: jest.fn(), listAll: jest.fn().mockResolvedValue([]) }
  const permissions = { getLimitedRoleIds: jest.fn().mockResolvedValue(null), removeByPaths: jest.fn(), removeByPrefix: jest.fn(), renamePathPrefix: jest.fn() }
  const files = { removeByPaths: jest.fn(), removeByPrefix: jest.fn(), listByPaths: jest.fn().mockResolvedValue(new Map()), upsertMany: jest.fn(), renamePathPrefix: jest.fn() }
  const logs = { create: jest.fn() }
  const service = new NetDiskManageService(minio as any, {} as any, permissions as any, files as any, { assertNoPendingUnder: jest.fn() } as any, logs as any)
  jest.spyOn(service, 'copyFile').mockResolvedValue(undefined)
  jest.spyOn(service, 'moveFile').mockResolvedValue(undefined)
  return { service, logs, minio }
}

describe('batch file operation object snapshots', () => {
  it.each(['delete', 'copy', 'cut'] as const)('records names and full source paths for %s, including directories', async (action) => {
    const { service, logs } = fixture()
    const items = [{ name: '报告.pdf', type: 'file' as const }, { name: '课程', type: 'dir' as const }]
    const user = { uid: 10 } as IAuthUser
    if (action === 'delete')
      await service.deleteMultiFileOrDir(items, '团队/', user)
    else if (action === 'copy')
      await service.copyMultiFileOrDir(items, '团队/', '归档/', user)
    else await service.moveMultiFileOrDir(items, '团队/', '归档/', user)
    expect(logs.create).toHaveBeenCalledTimes(1)
    expect(logs.create).toHaveBeenCalledWith(expect.objectContaining({
      operatorId: 10,
      module: 'file',
      action,
      targetName: '报告.pdf, 课程',
      detail: {
        sourceDir: '团队/',
        ...(action !== 'delete' && { targetDir: '归档/' }),
        items: [{ name: '报告.pdf', type: 'file', path: '团队/报告.pdf' }, { name: '课程', type: 'dir', path: '团队/课程/' }],
      },
    }))
  })

  it.each(['delete', 'copy', 'cut'] as const)('bounds %s display fields without losing full Unicode names in detail', async (action) => {
    const { service, logs } = fixture()
    const items = Array.from({ length: 4 }, (_, i) => ({ name: `${'📄'.repeat(180)}${i}.pdf`, type: 'file' as const }))
    const user = { uid: 10 } as IAuthUser
    if (action === 'delete')
      await service.deleteMultiFileOrDir(items, '', user)
    else if (action === 'copy')
      await service.copyMultiFileOrDir(items, '', '', user)
    else await service.moveMultiFileOrDir(items, '', '', user)
    const entry = logs.create.mock.calls[0][0]
    expect(Array.from(entry.targetName).length).toBeLessThanOrEqual(200)
    expect(Array.from(entry.summary).length).toBeLessThanOrEqual(500)
    expect(entry.targetName.endsWith('…')).toBe(true)
    expect(entry.detail.sourceDir).toBe('')
    expect(entry.detail.items.map((item: any) => item.name)).toEqual(items.map(item => item.name))
  })

  it('does not write a successful delete log when storage deletion fails', async () => {
    const { service, logs, minio } = fixture()
    minio.removeMany.mockRejectedValue(new Error('storage unavailable'))
    await expect(service.deleteMultiFileOrDir([{ name: '报告.pdf', type: 'file' }], '', { uid: 10 } as IAuthUser)).rejects.toThrow('storage unavailable')
    expect(logs.create).not.toHaveBeenCalled()
  })
})
