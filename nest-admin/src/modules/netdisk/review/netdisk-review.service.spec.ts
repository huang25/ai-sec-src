import { ForbiddenException, NotFoundException } from '@nestjs/common'

import { reviewPermissions } from './netdisk-review.permissions'
import { NetdiskReviewService } from './netdisk-review.service'

function fixture() {
  const query = {
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  }
  const pending = { id: 7, name: 'lesson.mp4', targetPath: 'team/', reviewKey: 'netdisk/team/lesson.mp4', uploaderId: 12, status: 'pending', size: '64', createdAt: new Date('2026-11-19T01:00:00Z') }
  const repository = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
    count: jest.fn().mockResolvedValue(3),
    findOneBy: jest.fn().mockResolvedValue(pending),
    update: jest.fn().mockResolvedValue(undefined),
  }
  const minio = {
    exists: jest.fn().mockResolvedValue(true),
    remove: jest.fn().mockResolvedValue(undefined),
    tryStat: jest.fn().mockResolvedValue({ size: 64, metaData: { 'uploader-id': '12' }, lastModified: new Date('2026-11-19T00:59:59Z') }),
    getDownloadUrl: jest.fn().mockResolvedValue('https://storage.example/read-only'),
  }
  const files = { upsert: jest.fn().mockResolvedValue(undefined) }
  const roles = { getRoleIdsByUser: jest.fn().mockResolvedValue([9]), hasAdminRole: jest.fn((ids: number[]) => ids.includes(1)) }
  const users = { getUsernamesByIds: jest.fn().mockResolvedValue(new Map()), getRoleNamesByIds: jest.fn().mockResolvedValue(new Map()) }
  const logs = { create: jest.fn().mockResolvedValue(undefined) }
  const menus = { getPermissions: jest.fn().mockResolvedValue([reviewPermissions.MANAGE]) }
  const service = new NetdiskReviewService(repository as any, minio as any, files as any, roles as any, users as any, logs as any, menus as any)
  return { service, repository, query, minio, files, roles, users, logs, menus, pending }
}

const reviewer = { uid: 42, roles: ['test'] } as IAuthUser

describe('netdiskReviewService role permissions', () => {
  it('allows a custom role with the assigned review permission to list and count records', async () => {
    const { service, menus, query, repository } = fixture()
    await expect(service.list({ status: 'pending', page: 1, pageSize: 10 }, reviewer)).resolves.toMatchObject({ total: 0, page: 1, pageSize: 10 })
    await expect(service.pendingCount(reviewer)).resolves.toBe(3)
    expect(menus.getPermissions).toHaveBeenCalledWith(reviewer.uid)
    expect(query.andWhere).not.toHaveBeenCalledWith('review.uploaderId = :currentUploaderId', expect.anything())
    expect(repository.count).toHaveBeenCalledWith({ where: { status: 'pending' } })
  })

  it('restricts personal lists and counts to the current user across every status', async () => {
    const { service, menus, query, repository } = fixture()
    menus.getPermissions.mockResolvedValue([reviewPermissions.LIST])
    for (const status of ['all', 'pending', 'approved', 'rejected']) {
      query.andWhere.mockClear()
      await service.list({ status }, reviewer)
      expect(query.andWhere).toHaveBeenCalledWith('review.uploaderId = :currentUploaderId', { currentUploaderId: 42 })
    }
    await service.pendingCount(reviewer)
    expect(repository.count).toHaveBeenCalledWith({ where: { status: 'pending', uploaderId: 42 } })
  })

  it.each(['approve', 'reject'])('does not grant %s operations through personal menu access', async (operation) => {
    const { service, menus, repository, minio } = fixture()
    menus.getPermissions.mockResolvedValue([reviewPermissions.LIST])
    await expect(operation === 'approve' ? service.approve(7, reviewer) : service.reject(7, '拒绝', reviewer)).rejects.toBeInstanceOf(ForbiddenException)
    expect(repository.findOneBy).not.toHaveBeenCalled()
    expect(minio.remove).not.toHaveBeenCalled()
  })

  it('previews a personal submission without team-directory permissions', async () => {
    const { service, menus, minio } = fixture()
    menus.getPermissions.mockResolvedValue([reviewPermissions.LIST])
    await expect(service.preview(7, { uid: 12 } as IAuthUser)).resolves.toEqual({ url: 'https://storage.example/read-only', size: 64 })
    expect(minio.getDownloadUrl).toHaveBeenCalledWith('netdisk/team/lesson.mp4')
  })

  it('hides other users submissions even when they share personal-page access', async () => {
    const { service, menus, minio } = fixture()
    menus.getPermissions.mockResolvedValue([reviewPermissions.LIST])
    await expect(service.preview(7, reviewer)).rejects.toBeInstanceOf(NotFoundException)
    expect(minio.tryStat).not.toHaveBeenCalled()
    expect(minio.getDownloadUrl).not.toHaveBeenCalled()
  })

  it('allows review managers to preview all submissions', async () => {
    const { service } = fixture()
    await expect(service.preview(7, reviewer)).resolves.toMatchObject({ size: 64 })
  })

  it.each(['replaced', 'modified', 'missing', 'rejected'])('does not expose %s content through historical records', async (state) => {
    const { service, minio, pending } = fixture()
    if (state === 'replaced')
      minio.tryStat.mockResolvedValue({ size: 64, metaData: { 'uploader-id': '99' }, lastModified: pending.createdAt })
    if (state === 'modified')
      minio.tryStat.mockResolvedValue({ size: 64, metaData: { 'uploader-id': '12' }, lastModified: new Date('2026-11-19T02:00:00Z') })
    if (state === 'missing')
      minio.tryStat.mockResolvedValue(null as any)
    if (state === 'rejected')
      pending.status = 'rejected'
    await expect(service.preview(7, reviewer)).rejects.toThrow()
    expect(minio.getDownloadUrl).not.toHaveBeenCalled()
  })

  it('allows an assigned custom reviewer to approve and records that user as reviewer', async () => {
    const { service, repository, files, logs } = fixture()
    await service.approve(7, reviewer)
    expect(files.upsert).toHaveBeenCalledWith(expect.objectContaining({ path: 'team/lesson.mp4', uploaderId: 12 }))
    expect(repository.update).toHaveBeenCalledWith(7, expect.objectContaining({ status: 'approved', reviewerId: 42 }))
    expect(logs.create).toHaveBeenCalledWith(expect.objectContaining({ operatorId: 42, action: 'review' }))
  })

  it('allows an assigned custom reviewer to reject and preserves the reason', async () => {
    const { service, repository, minio } = fixture()
    await service.reject(7, '材料不完整', reviewer)
    expect(minio.remove).toHaveBeenCalledWith('netdisk/team/lesson.mp4')
    expect(repository.update).toHaveBeenCalledWith(7, expect.objectContaining({ status: 'rejected', reviewerId: 42, remark: '材料不完整' }))
  })

  it.each(['list', 'count', 'approve', 'reject'])('denies unauthorized %s before reading records or mutating storage', async (operation) => {
    const { service, menus, repository, files, minio, logs } = fixture()
    menus.getPermissions.mockResolvedValue(['netdisk:manage:list', 'netdisk:manage:read'])
    const call = () => operation === 'list'
      ? service.list({}, reviewer)
      : operation === 'count'
        ? service.pendingCount(reviewer)
        : operation === 'approve' ? service.approve(7, reviewer) : service.reject(7, '', reviewer)
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException)
    expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    expect(repository.count).not.toHaveBeenCalled()
    expect(repository.findOneBy).not.toHaveBeenCalled()
    expect(repository.update).not.toHaveBeenCalled()
    expect(minio.remove).not.toHaveBeenCalled()
    expect(files.upsert).not.toHaveBeenCalled()
    expect(logs.create).not.toHaveBeenCalled()
  })

  it('keeps root administrators authorized when historical menu rows are absent', async () => {
    const { service, roles, menus } = fixture()
    roles.getRoleIdsByUser.mockResolvedValue([1])
    menus.getPermissions.mockResolvedValue([])
    await expect(service.pendingCount({ uid: 1 } as IAuthUser)).resolves.toBe(3)
    expect(menus.getPermissions).not.toHaveBeenCalled()
  })

  it('honors revocation on the next request instead of retaining the previous grant', async () => {
    const { service, menus } = fixture()
    await expect(service.pendingCount(reviewer)).resolves.toBe(3)
    menus.getPermissions.mockResolvedValue([])
    await expect(service.pendingCount(reviewer)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('does not trust an admin role name in the request without admin membership or a grant', async () => {
    const { service, menus } = fixture()
    menus.getPermissions.mockResolvedValue([])
    await expect(service.pendingCount({ uid: 42, roles: ['admin'] } as IAuthUser)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('allows an assigned reviewer to pass the pending-file visibility check', async () => {
    const { service, pending } = fixture()
    jest.spyOn(service, 'getPendingByPath').mockResolvedValue(pending as any)
    await expect(service.assertVisible('team/lesson.mp4', reviewer)).resolves.toBeUndefined()
  })

  it('keeps pending files hidden from other users without review authorization', async () => {
    const { service, pending, menus } = fixture()
    jest.spyOn(service, 'getPendingByPath').mockResolvedValue(pending as any)
    menus.getPermissions.mockResolvedValue([])
    await expect(service.assertVisible('team/lesson.mp4', reviewer)).rejects.toBeInstanceOf(NotFoundException)
    await expect(service.assertVisible('team/lesson.mp4')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('preserves uploader access without granting them review operations', async () => {
    const { service, pending, menus } = fixture()
    jest.spyOn(service, 'getPendingByPath').mockResolvedValue(pending as any)
    menus.getPermissions.mockResolvedValue([])
    await expect(service.assertVisible('team/lesson.mp4', { uid: pending.uploaderId } as IAuthUser)).resolves.toBeUndefined()
    await expect(service.pendingCount({ uid: pending.uploaderId } as IAuthUser)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('does not change upload-review requirements when granting review management', async () => {
    const { service, roles } = fixture()
    await expect(service.needsReview(42)).resolves.toBe(true)
    roles.getRoleIdsByUser.mockResolvedValue([1])
    await expect(service.needsReview(1)).resolves.toBe(false)
  })
})
