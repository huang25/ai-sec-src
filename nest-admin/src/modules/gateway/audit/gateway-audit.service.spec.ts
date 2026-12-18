import { Logger } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { Repository } from 'typeorm'

import { UserEntity } from '~/modules/user/user.entity'

import { GwAuditLogEntity } from '../entities/gw-audit-log.entity'
import { GatewayAuditService } from './gateway-audit.service'

jest.mock('../lib/newapi-client.service', () => ({ NewapiClientService: class {} }))

describe('gatewayAuditService', () => {
  const auditRepo = {
    create: jest.fn((value: Partial<GwAuditLogEntity>) => value),
    save: jest.fn(async (value: Partial<GwAuditLogEntity>) => value),
  }
  const userRepo = {
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => ({
      id: where.id,
      username: `user-${where.id}`,
      nickname: `User ${where.id}`,
    })),
  }
  const cls = {
    get: jest.fn((key: string) => ({ ip: '127.0.0.1', ua: 'test-agent' })[key]),
    getId: jest.fn(() => 'request-test-id'),
  }
  const service = new GatewayAuditService(
    auditRepo as unknown as Repository<GwAuditLogEntity>,
    userRepo as unknown as Repository<UserEntity>,
    cls as unknown as ClsService,
    {} as any,
  )

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('persists a sanitized snapshot with operator and request metadata', async () => {
    await service.record({
      operatorId: 5,
      targetUserId: 9,
      category: 'key',
      action: 'create',
      targetType: 'key',
      targetId: 12,
      targetName: 'developer',
      summary: '创建密钥 developer',
      reason: '由管理员批准，token=sk-live-secret-value-1234567890',
      afterData: {
        fingerprint: 'sk-abcd...wxyz',
        key: 'sk-live-plain-value',
        credential: 'upstream-secret',
        status: 'active',
        credentialChanged: true,
        expiresAt: new Date('2026-12-01T00:00:00Z'),
      },
    })

    expect(auditRepo.save).toHaveBeenCalledTimes(1)
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      operatorName: 'User 5',
      targetUserName: 'User 9',
      requestId: 'request-test-id',
      ip: '127.0.0.1',
      userAgent: 'test-agent',
      reason: '由管理员批准，[redacted]',
      afterData: {
        fingerprint: 'sk-abcd...wxyz',
        key: '[redacted]',
        credential: '[redacted]',
        status: 'active',
        credentialChanged: true,
        expiresAt: '2026-12-01T00:00:00.000Z',
      },
    }))
  })

  it('does not fail a completed mutation when audit persistence is unavailable', async () => {
    const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    auditRepo.save.mockRejectedValueOnce(new Error('database unavailable'))

    await expect(service.record({
      operatorId: 5,
      category: 'channel',
      action: 'update',
      targetType: 'channel',
      targetId: 2,
      targetName: 'primary',
      summary: '更新渠道 primary',
    })).resolves.toBeUndefined()

    expect(loggerSpy).toHaveBeenCalled()
    loggerSpy.mockRestore()
  })

  it('applies all filters before paging and includes the final millisecond of the end second', async () => {
    const qb: any = {
      andWhere: jest.fn().mockReturnThis(),
      clone: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(23),
      getMany: jest.fn().mockResolvedValue([{ id: 7 }]),
    }
    const queryService = new GatewayAuditService({ createQueryBuilder: () => qb } as any, userRepo as any, cls as any, {} as any)
    const result = await queryService.list({ category: 'quota', action: 'adjust', operator_id: 5, target_user_id: 9, keyword: '额度', start_timestamp: 100, end_timestamp: 200, page: 3, pageSize: 10 })
    expect(result.total).toBe(23)
    expect(qb.skip).toHaveBeenCalledWith(20)
    expect(qb.take).toHaveBeenCalledWith(10)
    expect(qb.andWhere).toHaveBeenCalledWith('audit.createdAt < :end', { end: new Date(201000) })
    expect(qb.andWhere).toHaveBeenCalledWith('audit.targetUserId = :targetUserId', { targetUserId: 9 })
    qb.getCount.mockResolvedValue(5001)
    await expect(queryService.export({})).rejects.toThrow('5000')
    await expect(queryService.list({ start_timestamp: 201, end_timestamp: 100 })).rejects.toThrow('开始时间')
  })

  it('supports fuzzy names instead of asking users to provide internal IDs', async () => {
    const qb: any = {
      andWhere: jest.fn().mockReturnThis(),
      clone: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
      getMany: jest.fn().mockResolvedValue([]),
    }
    const queryService = new GatewayAuditService({ createQueryBuilder: () => qb } as any, userRepo as any, cls as any, {} as any)
    await queryService.list({ operator_name: ' 张三 ', target_user_name: ' 李四 ' } as any)
    expect(qb.andWhere).toHaveBeenCalledWith('audit.operatorName ILIKE :operatorName', { operatorName: '%张三%' })
    expect(qb.andWhere).toHaveBeenCalledWith('audit.targetUserName ILIKE :targetUserName', { targetUserName: '%李四%' })
  })

  it('resolves channel names for existing list, detail and export without rewriting audit history', async () => {
    const row = { id: 3, category: 'model', summary: '渠道 6 新增模型 example', beforeData: null, afterData: { channelIds: [6], upstreamMap: { 6: 'upstream' } } }
    const qb: any = { clone: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), addOrderBy: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), take: jest.fn().mockReturnThis(), getCount: jest.fn().mockResolvedValue(1), getMany: jest.fn().mockResolvedValue([row]) }
    const repo = { createQueryBuilder: () => qb, findOneBy: jest.fn(async () => row), query: jest.fn(async () => [{ id: '6', name: '企业 DeepSeek' }]), save: jest.fn() }
    const queryService = new GatewayAuditService(repo as any, userRepo as any, cls as any, {} as any)
    for (const record of [(await queryService.list({})).items[0], await queryService.detail(3), (await queryService.export({})).items[0]]) {
      expect(record.summary).toBe('渠道「企业 DeepSeek」新增模型 example')
      expect(record).toHaveProperty('channelNames', { 6: '企业 DeepSeek' })
    }
    expect(row.summary).toBe('渠道 6 新增模型 example')
    expect(repo.save).not.toHaveBeenCalled()
  })

  it('resolves authorization user, role and model names and snapshots names for new events', async () => {
    const row = { id: 3, category: 'authorization', targetType: 'grant', targetName: '角色 #8 / 模型 #12', summary: '撤销模型 #12 的授权', beforeData: { subjectType: 'ROLE', subjectId: 8, modelId: 12 }, afterData: null }
    const repo = { findOneBy: jest.fn(async () => row), query: jest.fn(async () => [
      { key: 'role:8', name: '测评管理员' },
      { key: 'model:12', name: 'deepseek-v4-pro' },
    ]), create: jest.fn(value => value), save: jest.fn() }
    const queryService = new GatewayAuditService(repo as any, userRepo as any, cls as any, {} as any)
    expect(await queryService.detail(3)).toMatchObject({
      targetName: '角色「测评管理员」 / 模型「deepseek-v4-pro」',
      summary: '撤销模型「deepseek-v4-pro」 的授权',
      beforeData: { subjectName: '测评管理员', modelName: 'deepseek-v4-pro' },
    })
    expect(row.targetName).toBe('角色 #8 / 模型 #12')
    await queryService.record({ ...row, operatorId: 5, action: 'revoke', targetId: 3 } as any)
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({
      beforeData: expect.objectContaining({ subjectName: '测评管理员', modelName: 'deepseek-v4-pro' }),
    }))
    repo.query.mockResolvedValue([])
    row.beforeData = { ...row.beforeData, subjectName: '原角色名称', modelName: '原模型名称' } as any
    expect(await queryService.detail(3)).toMatchObject({ targetName: '角色「原角色名称」 / 模型「原模型名称」' })
  })
})
