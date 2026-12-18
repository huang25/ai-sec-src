import { NetDiskManageService } from './manage.service'

function fixture() {
  const minio = {
    listPage: jest.fn().mockResolvedValue({ objects: [], prefixes: [], nextToken: null }),
    listAll: jest.fn().mockResolvedValue([]),
    tryStat: jest.fn().mockResolvedValue(null),
  }
  const permissions = { getLimitedRoleIds: jest.fn().mockResolvedValue(null) }
  const files = { listByPaths: jest.fn().mockResolvedValue(new Map()) }
  const reviews = { getPendingPaths: jest.fn().mockResolvedValue(new Set()) }
  const service = new NetDiskManageService(
    minio as any,
    {} as any,
    permissions as any,
    files as any,
    reviews as any,
    {} as any,
  )
  return { service, minio, permissions, files, reviews }
}

describe('team folder update time', () => {
  it('takes the newest lastModified of all objects under the folder, including subfolders', async () => {
    const { service, minio } = fixture()
    minio.listAll.mockResolvedValue([
      { key: 'netdisk/a/b/', size: 0, etag: '', lastModified: new Date('2026-01-01T00:00:00Z') },
      { key: 'netdisk/a/b/c.txt', size: 1, etag: '', lastModified: new Date('2026-01-05T00:00:00Z') },
      { key: 'netdisk/a/b/sub/d.txt', size: 1, etag: '', lastModified: new Date('2026-01-03T00:00:00Z') },
    ])

    const time = await (service as any).resolveDirUpdateTime('netdisk/a/b/')

    expect(time.toISOString()).toBe('2026-01-05T00:00:00.000Z')
    expect(minio.listAll).toHaveBeenCalledWith('netdisk/a/b/')
    expect(minio.tryStat).not.toHaveBeenCalled()
  })

  it('uses the placeholder object creation time for an empty folder', async () => {
    const { service, minio } = fixture()
    // 空目录：listAll 只返回占位对象（key 与目录前缀相同），其时间即创建时间
    minio.listAll.mockResolvedValue([
      { key: 'netdisk/a/b/', size: 0, etag: '', lastModified: new Date('2025-12-20T08:00:00Z') },
    ])

    const time = await (service as any).resolveDirUpdateTime('netdisk/a/b/')

    expect(time.toISOString()).toBe('2025-12-20T08:00:00.000Z')
  })

  it('falls back to statObject when the folder prefix has no object at all', async () => {
    const { service, minio } = fixture()
    minio.listAll.mockResolvedValue([])
    minio.tryStat.mockResolvedValue({ lastModified: new Date('2025-12-01T00:00:00Z'), size: 0 })

    const time = await (service as any).resolveDirUpdateTime('netdisk/a/b/')

    expect(time.toISOString()).toBe('2025-12-01T00:00:00.000Z')
    expect(minio.tryStat).toHaveBeenCalledWith('netdisk/a/b/')
  })

  it('reuses the cached result within the TTL window', async () => {
    const { service, minio } = fixture()
    minio.listAll.mockResolvedValue([
      { key: 'netdisk/a/b/c.txt', size: 1, etag: '', lastModified: new Date('2026-01-05T00:00:00Z') },
    ])

    await (service as any).resolveDirUpdateTime('netdisk/a/b/')
    await (service as any).resolveDirUpdateTime('netdisk/a/b/')

    expect(minio.listAll).toHaveBeenCalledTimes(1)
  })

  it('recomputes after the cache is invalidated by a content mutation', async () => {
    const { service, minio } = fixture()
    minio.listAll.mockResolvedValue([
      { key: 'netdisk/a/b/c.txt', size: 1, etag: '', lastModified: new Date('2026-01-05T00:00:00Z') },
    ])

    await (service as any).resolveDirUpdateTime('netdisk/a/b/')
    service.invalidateDirUpdateTimeCache()
    await (service as any).resolveDirUpdateTime('netdisk/a/b/')

    expect(minio.listAll).toHaveBeenCalledTimes(2)
  })

  it('fills dir putTime when listing the team files page', async () => {
    const { service, minio } = fixture()
    minio.listPage.mockResolvedValue({
      objects: [
        {
          key: 'netdisk/team/新建文件夹/',
          size: 0,
          etag: '',
          lastModified: new Date('2025-12-20T08:00:00Z'),
        },
      ],
      prefixes: ['netdisk/team/新建文件夹/'],
      nextToken: null,
    })
    minio.listAll.mockResolvedValue([
      { key: 'netdisk/team/新建文件夹/', size: 0, etag: '', lastModified: new Date('2025-12-20T08:00:00Z') },
      { key: 'netdisk/team/新建文件夹/a.txt', size: 1, etag: '', lastModified: new Date('2026-01-05T00:00:00Z') },
    ])

    const result = await service.getFileList('team/')

    expect(result.list).toHaveLength(1)
    expect(result.list[0].type).toBe('dir')
    expect((result.list[0].putTime as Date).toISOString()).toBe('2026-01-05T00:00:00.000Z')
  })
})
