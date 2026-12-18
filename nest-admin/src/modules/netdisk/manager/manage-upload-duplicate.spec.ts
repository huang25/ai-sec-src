import { NetDiskManageService } from './manage.service'

function fixture() {
  const minio = {
    exists: jest.fn().mockResolvedValue(true),
    maxFileSize: 100 * 1024 * 1024,
  }
  const permissions = { getLimitedRoleIds: jest.fn().mockResolvedValue(null) }
  const reviews = {
    needsReview: jest.fn().mockResolvedValue(false),
    getPendingByPath: jest.fn().mockResolvedValue(null),
  }
  const service = new NetDiskManageService(
    minio as any,
    {} as any,
    permissions as any,
    {} as any,
    reviews as any,
    {} as any,
  )
  return { service }
}

describe('netdisk upload duplicate guard', () => {
  it('returns an actionable message when the same file already exists', async () => {
    const { service } = fixture()
    const file = { filename: '1Frame 92.png', mimetype: 'image/png', file: {} } as any

    await expect(service.uploadFile(file, '', { uid: 1 } as IAuthUser, 3261935))
      .rejects
      .toThrow('同名文件已存在，请重命名后上传或先删除已有文件')
  })
})
