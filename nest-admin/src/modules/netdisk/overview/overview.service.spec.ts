import { NetDiskOverviewService } from './overview.service'

describe('netDiskOverview date filters', () => {
  const query = jest.fn(async () => [])
  const service = new NetDiskOverviewService({} as any, { query } as any, {} as any)

  beforeEach(() => query.mockClear())

  it('does not restrict behavior, trend or ranking dates until a range is chosen', async () => {
    await service.getViewBehavior()
    await service.getViewTrend()
    await service.getFileRanking()
    for (const [sql] of query.mock.calls as unknown as [string][]) {
      expect(sql).toContain('module = \'file\'')
      expect(sql).not.toContain('created_at >=')
      expect(sql).not.toContain('created_at <=')
    }
  })

  it('applies the selected natural day boundaries', async () => {
    await service.getViewBehavior({ start: '2026-11-01', end: '2026-11-16' })
    const [sql, params] = query.mock.calls[0] as unknown as [string, string[]]
    expect(sql).toContain('created_at >= $1')
    expect(sql).toContain('created_at <= $2')
    expect(params).toEqual(['2026-11-01 00:00:00', '2026-11-16 23:59:59'])
  })
})

describe('team file operation records', () => {
  it('queries all file operators with fixed scope, bounded paging and safe display fields', async () => {
    const rows = [{ id: 1, operatorName: '甲' }, { id: 2, operatorName: '乙' }]
    const query = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([rows, 2]),
    }
    const service = new NetDiskOverviewService({} as any, { createQueryBuilder: () => query } as any, {} as any)
    const result = await service.getOperations({ page: 2, pageSize: 200 })
    expect(result.items).toEqual(rows)
    expect(query.where).toHaveBeenCalledWith('operation.module = :module', { module: 'file' })
    expect(query.andWhere).not.toHaveBeenCalled()
    expect(query.take).toHaveBeenCalledWith(100)
    expect(query.skip).toHaveBeenCalledWith(100)
    expect(query.select).toHaveBeenCalledWith(['operation.id', 'operation.createdAt', 'operation.operatorName', 'operation.action', 'operation.targetName'])

    await service.getOperations({ keyword: '  甲  ', start: '2026-11-01', end: '2026-11-20' })
    expect(query.andWhere).toHaveBeenCalledWith('operation.operatorName ILIKE :keyword', { keyword: '%甲%' })
    expect(query.andWhere).toHaveBeenCalledWith('operation.createdAt >= :start', { start: '2026-11-01 00:00:00' })
    expect(query.andWhere).toHaveBeenCalledWith('operation.createdAt <= :end', { end: '2026-11-20 23:59:59' })
  })
})
