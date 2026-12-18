import { BadRequestException, ForbiddenException } from '@nestjs/common'

import { NetDiskManageService } from './manage.service'

function fixture() {
  const minio = { move: jest.fn().mockResolvedValue(undefined) }
  const permissions = {
    getLimitedRoleIds: jest.fn().mockResolvedValue(null),
    checkAction: jest.fn().mockResolvedValue(true),
    renamePath: jest.fn().mockResolvedValue(undefined),
  }
  const files = { renamePath: jest.fn().mockResolvedValue(undefined) }
  const reviews = { assertMutable: jest.fn().mockResolvedValue(undefined) }
  const service = new NetDiskManageService(minio as any, {} as any, permissions as any, files as any, reviews as any, {} as any)
  return { service, minio, permissions, files, reviews }
}

describe('team file rename extension protection', () => {
  it.each([
    ['lesson.mp4', '新课程.mp4'],
    ['report.v2.PDF', '新报告.PDF'],
    ['archive.tar.gz', '新归档.tar.gz'],
    ['README', '说明'],
    ['.env', '.config'],
    ['a.txt', 'name.with.dots.txt'],
  ])('keeps the original extension when renaming %s to %s', async (name, toName) => {
    const { service, minio, permissions, files } = fixture()
    await service.renameFile('team/', name, toName, { uid: 1 } as IAuthUser)
    expect(minio.move).toHaveBeenCalledTimes(1)
    expect(permissions.renamePath).toHaveBeenCalledWith(`team/${name}`, `team/${toName}`)
    expect(files.renamePath).toHaveBeenCalledWith(`team/${name}`, `team/${toName}`)
  })

  it.each([
    ['lesson.mp4', 'lesson.pdf'],
    ['lesson.mp4', 'lesson'],
    ['README', 'README.txt'],
    ['photo.JPG', 'photo.jpg'],
    ['hidden.env', '.env'],
  ])('rejects changing the extension of %s to %s before any writes', async (name, toName) => {
    const { service, minio, permissions, files } = fixture()
    await expect(service.renameFile('team/', name, toName, { uid: 1 } as IAuthUser)).rejects.toBeInstanceOf(BadRequestException)
    expect(minio.move).not.toHaveBeenCalled()
    expect(permissions.renamePath).not.toHaveBeenCalled()
    expect(files.renamePath).not.toHaveBeenCalled()
  })

  it('still requires the existing move permission', async () => {
    const { service, minio, permissions } = fixture()
    permissions.getLimitedRoleIds.mockResolvedValue([2])
    permissions.checkAction.mockResolvedValue(false)
    await expect(service.renameFile('team/', 'a.txt', 'b.txt', { uid: 2 } as IAuthUser)).rejects.toBeInstanceOf(ForbiddenException)
    expect(minio.move).not.toHaveBeenCalled()
  })
})
