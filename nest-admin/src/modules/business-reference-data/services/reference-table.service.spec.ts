import { NotFoundException } from '@nestjs/common'

import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import { ReferenceTableService } from './reference-table.service'

interface ManagerMock {
  manager: any
  update: jest.Mock
  rowCount: jest.Mock
  columnCount: jest.Mock
}

function createManager(source: Record<string, any> | null, counts = { rows: 3, columns: 4 }): ManagerMock {
  const queryBuilder: any = {}
  queryBuilder.setLock = jest.fn(() => queryBuilder)
  queryBuilder.where = jest.fn(() => queryBuilder)
  queryBuilder.getOne = jest.fn(async () => source)

  const rowCount = jest.fn(async () => counts.rows)
  const columnCount = jest.fn(async () => counts.columns)
  const update = jest.fn(async () => ({ affected: 1 }))

  const manager: any = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === ReferenceTableEntity)
        return { createQueryBuilder: () => queryBuilder }
      if (entity === ReferenceRowEntity)
        return { count: rowCount }
      return { count: columnCount }
    }),
    update,
  }
  return { manager, update, rowCount, columnCount }
}

function createService(transaction: jest.Mock) {
  return new ReferenceTableService(
    {} as any,
    {} as any,
    {} as any,
    { transaction } as any,
    {} as any,
  )
}

it('列表优先按创建时间倒序，同一创建时间按 ID 倒序分页', async () => {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 11]),
  }
  const service = new ReferenceTableService({ createQueryBuilder: () => qb } as any, {} as any, {} as any, {} as any, {} as any)

  await service.list({ page: 2, pageSize: 10 })

  expect(qb.orderBy.mock.calls).toEqual([['s.created_at', 'DESC']])
  expect(qb.addOrderBy.mock.calls).toEqual([['s.id', 'DESC']])
  expect(qb.skip).toHaveBeenCalledWith(10)
})

it('列表关键词只匹配名称，多个标签按逗号拆分后任一匹配', async () => {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  }
  const service = new ReferenceTableService({ createQueryBuilder: () => qb } as any, {} as any, {} as any, {} as any, {} as any)

  await service.list({ page: 1, pageSize: 10, keyword: '编码', tag: '供应商, 内部' })

  expect(qb.andWhere.mock.calls).toEqual([
    ['s.tags && :tags::varchar[]', { tags: ['供应商', '内部'] }],
    ['s.name ILIKE :kw', { kw: '%编码%' }],
  ])
})

it('创建时间区间按北京时间切日为半开区间', async () => {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  }
  const service = new ReferenceTableService({ createQueryBuilder: () => qb } as any, {} as any, {} as any, {} as any, {} as any)

  await service.list({ page: 1, pageSize: 10, startDate: '2026-11-01', endDate: '2026-11-30' })

  const calls = qb.andWhere.mock.calls as Array<[string, Record<string, Date>]>
  const from = calls.find(([sql]) => sql === 's.created_at >= :createdFrom')
  const to = calls.find(([sql]) => sql === 's.created_at < :createdTo')
  // 11-01 00:00 (+08:00) = 10-31T16:00Z；12-01 00:00 (+08:00) = 11-30T16:00Z
  expect(from?.[1].createdFrom.toISOString()).toBe('2026-10-31T16:00:00.000Z')
  expect(to?.[1].createdTo.toISOString()).toBe('2026-11-30T16:00:00.000Z')
})

it('创建时间起止颠倒时报错，不进入查询', async () => {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  }
  const service = new ReferenceTableService({ createQueryBuilder: () => qb } as any, {} as any, {} as any, {} as any, {} as any)

  await expect(service.list({ page: 1, pageSize: 10, startDate: '2026-12-02', endDate: '2026-11-01' }))
    .rejects
    .toThrow('开始日期不能晚于结束日期')
  expect(qb.andWhere).not.toHaveBeenCalled()
})

describe('dsSourceService.recountStats', () => {
  it('同时统计行数与列数并写回', async () => {
    const { manager, update } = createManager({ id: 'src-1', currentVersionId: 'ver-1' })
    const service = createService(jest.fn())

    const result = await service.recountStats('src-1', manager)

    expect(result).toEqual({ rowCount: 3, columnCount: 4 })
    expect(update).toHaveBeenCalledWith(ReferenceTableEntity, { id: 'src-1' }, { rowCount: 3, columnCount: 4 })
  })

  it('基础数据表不存在时报 404', async () => {
    const { manager } = createManager(null)
    const service = createService(jest.fn())

    await expect(service.recountStats('missing', manager)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('不传 manager 时自开事务，并在事务内完成统计', async () => {
    const { manager, update } = createManager({ id: 'src-1', currentVersionId: 'ver-1' })
    const transaction = jest.fn(async (callback: (em: any) => Promise<unknown>) => callback(manager))
    const service = createService(transaction)

    const result = await service.recountStats('src-1')

    expect(transaction).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ rowCount: 3, columnCount: 4 })
    expect(update).toHaveBeenCalled()
  })
})

it('互斥拒绝时不执行回调，回调失败也释放锁', async () => {
  const service = createService(jest.fn())
  const owner = new Date()
  jest.spyOn(service, 'tryLockImport').mockResolvedValueOnce(null).mockResolvedValue(owner)
  const unlock = jest.spyOn(service, 'unlockImport').mockResolvedValue(undefined)
  const action = jest.fn(async () => {
    throw new Error('failed')
  })
  await expect(service.withWriteLock('s', action)).rejects.toThrow('正在更新')
  expect(action).not.toHaveBeenCalled()
  await expect(service.withWriteLock('s', action)).rejects.toThrow('failed')
  expect(unlock).toHaveBeenCalledTimes(1)
  expect(unlock).toHaveBeenCalledWith('s', owner)
})

it('日志落库故障只记录不含数据的告警，不改变业务结果', async () => {
  const logs: any = { create: (x: any) => x, save: jest.fn().mockRejectedValue(new Error('secret')), insert: jest.fn().mockRejectedValue(new Error('secret')) }
  const service = new ReferenceTableService({} as any, {} as any, logs, {} as any, {} as any)
  const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined)
  await expect(service.writeLog({ sourceId: 's', action: 'row.update', after: { private: 'secret' } })).resolves.toBeUndefined()
  await expect(service.writeLogs([{ sourceId: 's', action: 'row.update' }])).resolves.toBe(0)
  expect(JSON.stringify(error.mock.calls)).not.toContain('secret')
})

it('拒绝旧接口无列创建', async () => {
  await expect(createService(jest.fn()).create({ name: '空源' }, 1)).rejects.toThrow('包含表头')
})
