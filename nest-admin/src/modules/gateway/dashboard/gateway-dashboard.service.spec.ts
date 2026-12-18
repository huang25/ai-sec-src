import { GatewayRequestLogService } from '../lib/gateway-request-log.service'
import { GatewayDashboardService } from './gateway-dashboard.service'

describe('gatewayDashboardService', () => {
  const accounts = [
    { userId: 1, newapiUserId: 11, newapiUsername: 'plat-1', displayName: '同名员工' },
    { userId: 2, newapiUserId: 22, newapiUsername: 'plat-2', displayName: '同名员工' },
  ]
  const dto = { start: '2026-10-01', end: '2026-10-07', scope: 'self' as const }
  const aggregate = {
    day: '2026-10-01',
    na_user_id: '11',
    model: 'model-a',
    cnt: 3,
    ok_cnt: 1,
    fail_cnt: 1,
    unknown_cnt: 1,
    attempt_cnt: 4,
    missing_capture_cnt: 2,
    input_tokens: 30,
    output_tokens: 10,
    quota_raw: 250000,
    latency_sum: 2000,
    latency_count: 1,
  }

  function fixture(items: any[] = [aggregate]) {
    const db = { query: jest.fn(async (_sql: string, _params: unknown[] = []) => items) }
    const repository = {
      find: jest.fn(async () => accounts),
      findBy: jest.fn(async ({ userId }: { userId: number }) => accounts.filter(a => a.userId === userId)),
    }
    const modelRepo = {
      count: jest.fn(async (opts?: { where?: { status?: string } }) =>
        opts?.where?.status === 'enabled' ? 2 : 3),
    }
    const keyRepo = {
      count: jest.fn(async (opts?: { where?: { status?: string, userId?: number } }) => {
        if (opts?.where?.status === 'active')
          return opts.where.userId ? 1 : 4
        return 0
      }),
    }
    const grantService = {
      effective: jest.fn(async () => ({ items: [
        { effective: true },
        { effective: true },
        { effective: false },
        { effective: true },
        { effective: true },
        { effective: false },
      ] })),
    }
    const users = { find: jest.fn(async () => [
      { id: 1, avatar: '/uploads/member-1.png' },
      { id: 2, avatar: '' },
    ]) }
    const service = new GatewayDashboardService(
      new GatewayRequestLogService(db as any),
      repository as any,
      modelRepo as any,
      keyRepo as any,
      grantService as any,
      users as any,
    )
    return { service, db, repository, modelRepo, keyRepo, grantService, users }
  }

  it('maps aggregate rows to the dashboard contract with settled CNY quota and token parts', async () => {
    const { service, db } = fixture()
    const result = await service.overview(dto, 1, true)

    expect(result.can_view_org).toBe(true)
    expect(result.rows).toEqual([{
      day: '2026-10-01',
      user: '1',
      userId: 1,
      userName: '同名员工',
      userAvatar: '/uploads/member-1.png',
      model: 'model-a',
      count: 3,
      success: 1,
      failures: 1,
      unknown: 1,
      attempts: 4,
      missingCapture: 2,
      tokens: 40,
      inputTokens: 30,
      outputTokens: 10,
      quota: 0.5,
      latencySum: 2000,
      latencyCount: 1,
    }])
    // 个人范围只按本人 newapi 账号聚合，且使用 UTC+08 自然日闭区间
    const [, params] = db.query.mock.calls[0] as [string, unknown[]]
    expect(params).toEqual([
      [11],
      Date.parse('2026-10-01T00:00:00+08:00') / 1000,
      Date.parse('2026-10-07T23:59:59+08:00') / 1000,
    ])
  })

  it('includes all dates by default while keeping the personal account scope', async () => {
    const { service, db } = fixture()
    const result = await service.overview({ scope: 'self' }, 1, true)
    expect(result.rows).toHaveLength(1)
    const [sql, params] = db.query.mock.calls[0]
    expect(params).toEqual([[11]])
    expect(sql).not.toContain('created_at BETWEEN')
    await expect(service.overview({ start: dto.start }, 1, true)).rejects.toThrow('日期范围')
  })

  it('maps member avatars by platform ID and falls back for missing avatars', async () => {
    const { service, users } = fixture([aggregate, { ...aggregate, na_user_id: 22 }])
    users.find.mockResolvedValue([{ id: 2, avatar: '' }, { id: 1, avatar: '/uploads/member-1.png' }])
    const result = await service.overview({ ...dto, scope: 'org' }, 1, true)
    expect(result.rows.map(row => [row.userId, row.userAvatar])).toEqual([[1, '/uploads/member-1.png'], [2, '']])
    expect(users.find).toHaveBeenCalledTimes(1)
  })

  it('uses only mapped platform accounts for organization scope and drops unknown gateway users', async () => {
    const { service, db } = fixture([aggregate, { ...aggregate, na_user_id: 99, day: '2026-10-02' }])
    const result = await service.overview({ ...dto, scope: 'org' }, 1, true)

    expect(result.rows.map(row => row.user)).toEqual(['1'])
    const [, orgParams] = db.query.mock.calls[0] as [string, unknown[]]
    expect(orgParams[0]).toEqual([11, 22])
  })

  it('preserves sub-cent settlement precision instead of rounding each daily model subtotal', async () => {
    const { service } = fixture([{ ...aggregate, quota_raw: '30225' }])
    expect((await service.overview(dto, 1, false)).rows[0].quota).toBe(0.06045)
  })

  it('separates employees sharing the same display name by platform user id', async () => {
    const { service } = fixture([aggregate, { ...aggregate, na_user_id: 22 }])
    const result = await service.overview({ ...dto, scope: 'org' }, 1, true)

    expect(result.rows.map(row => [row.user, row.userId])).toEqual([['1', 1], ['2', 2]])
  })

  it('queries the entire selected range beyond 31 days, including the end date', async () => {
    const { service, db } = fixture()
    await service.overview({ start: '2026-06-01', end: '2026-12-31', scope: 'org' }, 1, true)
    expect(db.query.mock.calls[0][1]).toEqual([
      [11, 22],
      Date.parse('2026-06-01T00:00:00+08:00') / 1000,
      Date.parse('2026-12-31T23:59:59+08:00') / 1000,
    ])
  })

  it('rejects organization access, invalid ranges and unauthenticated calls before querying', async () => {
    const { service, db } = fixture()
    await expect(service.overview({ ...dto, scope: 'org' }, 1, false)).rejects.toThrow('无权')
    await expect(service.overview(dto, 0, false)).rejects.toThrow('未登录')
    for (const range of [
      { start: '2026-10-08', end: '2026-10-01' },
      { start: '2026-02-30', end: '2026-03-05' },
      { start: 'bad-date', end: '2026-10-07' },
    ])
      await expect(service.overview({ ...dto, ...range }, 1, false)).rejects.toThrow('日期范围')
    expect(db.query).not.toHaveBeenCalled()
  })

  it('returns empty for a personal account that has no new-api mapping without querying', async () => {
    const { service, db } = fixture()
    expect((await service.overview(dto, 999, false)).rows).toEqual([])
    expect(db.query).not.toHaveBeenCalled()
  })

  it('reports organization health as enabled models over catalog size and organization-wide active keys', async () => {
    const { service, keyRepo } = fixture()
    const result = await service.overview({ ...dto, scope: 'org' }, 1, true)

    expect(result.health).toEqual({ scope: 'org', models_enabled: 2, models_total: 3, keys_enabled: 4 })
    expect(keyRepo.count).toHaveBeenCalledWith({ where: { status: 'active' } })
  })

  it('reports personal health as effective grants and own active keys', async () => {
    const { service, keyRepo, grantService } = fixture()
    const result = await service.overview(dto, 1, false)

    expect(result.health).toEqual({ scope: 'self', models_enabled: 4, models_total: 3, keys_enabled: 1 })
    expect(grantService.effective).toHaveBeenCalledWith(1)
    expect(keyRepo.count).toHaveBeenCalledWith({ where: { status: 'active', userId: 1 } })
  })

  it('keeps rows available and health nulled when the catalog read fails', async () => {
    const { service, modelRepo } = fixture()
    modelRepo.count.mockRejectedValueOnce(new Error('db down'))
    const result = await service.overview(dto, 1, false)

    expect(result.rows.length).toBe(1)
    expect(result.health).toBeNull()
  })
})
