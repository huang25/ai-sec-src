import { NewapiEndpoint } from '../gateway.constant'
import { ChannelService } from './channel.service'

jest.mock('../model/model.service', () => ({ ModelService: class {} }))
jest.mock('../audit/gateway-audit.service', () => ({ GatewayAuditService: class {} }))
jest.mock('~/modules/system/log/services/operation-log.service', () => ({ OperationLogService: class {} }))

describe('channel deep test upstream connectivity', () => {
  const channelId = 7
  const userId = 10
  const model = 'test-model'
  let client: { get: jest.Mock, getRaw: jest.Mock }
  let records: { create: jest.Mock, save: jest.Mock }
  let service: ChannelService

  beforeEach(() => {
    client = {
      get: jest.fn().mockResolvedValue({ id: channelId, models: model }),
      getRaw: jest.fn(),
    }
    records = {
      create: jest.fn(row => row),
      save: jest.fn(async rows => rows),
    }
    service = new ChannelService(client as any, {} as any, {} as any, records as any, {} as any, {} as any)
  })

  it.each([
    ['unreachable channel address', 'connect ECONNREFUSED 127.0.0.1:1'],
    ['invalid API key', '上游 API Key 无效'],
    ['request timeout', 'timeout of 35000ms exceeded'],
  ])('fails connectivity and persists the reason for %s', async (_scenario, message) => {
    client.getRaw.mockRejectedValue(new Error(message))

    const result = await service.deepTest(channelId, userId, model)

    expect(result.all_pass).toBe(false)
    for (const type of ['connectivity', 'chat']) {
      expect(result.items).toContainEqual(expect.objectContaining({
        test_type: type,
        result: 'fail',
        detail: expect.objectContaining({ ok: false, message }),
      }))
    }
    expect(records.save).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ channelId, testType: 'connectivity', result: 'fail', testedBy: userId, detail: expect.objectContaining({ ok: false, message }) }),
    ]))
  })

  it('fails connectivity when the channel test explicitly reports failure', async () => {
    client.getRaw.mockResolvedValue({ success: false, message: '上游认证失败', time: 0.12 })

    const result = await service.deepTest(channelId, userId, model)

    expect(result.all_pass).toBe(false)
    expect(result.items.find(item => item.test_type === 'connectivity')).toMatchObject({
      result: 'fail',
      detail: { ok: false, message: '上游认证失败' },
    })
  })

  it.each([undefined, null, {}, { success: 'true' }])('does not treat an unconfirmed response %j as success', async (response) => {
    client.getRaw.mockResolvedValue(response)

    const result = await service.deepTest(channelId, userId, model)

    expect(result.all_pass).toBe(false)
    for (const type of ['connectivity', 'chat'])
      expect(result.items.find(item => item.test_type === type)?.result).toBe('fail')
    expect(result.items.find(item => item.test_type === 'connectivity')?.detail.message).toBeTruthy()
  })

  it('passes only after a successful upstream test and keeps unsupported checks skipped', async () => {
    client.getRaw.mockResolvedValue({ success: true, message: '', time: 0.123 })

    const result = await service.deepTest(channelId, userId, model)

    expect(client.getRaw).toHaveBeenCalledWith(NewapiEndpoint.channelTest(channelId), { model }, 35000)
    expect(result.all_pass).toBe(true)
    expect(result.retest_model).toBe(model)
    for (const type of ['connectivity', 'chat'])
      expect(result.items.find(item => item.test_type === type)).toMatchObject({ result: 'pass', detail: { ok: true } })
    expect(result.items.find(item => item.test_type === 'chat')?.latency_ms).toBe(123)
    for (const type of ['stream', 'usage', 'tools'])
      expect(result.items.find(item => item.test_type === type)?.result).toBe('skipped')
    expect(records.save).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ testType: 'connectivity', result: 'pass' }),
    ]))
  })
})

describe('channel list latest platform test results', () => {
  const testedAt = new Date('2026-11-17T08:00:00Z')
  let client: { get: jest.Mock }
  let query: Record<string, jest.Mock>
  let repo: { createQueryBuilder: jest.Mock }
  let service: ChannelService

  const batch = (channelId: number, results: Record<string, string>, latencyMs = 0) => Object.entries(results)
    .map(([testType, result], index) => ({
      id: channelId * 10 + index,
      channelId,
      testType,
      result,
      testedAt,
      latencyMs: testType === 'chat' ? latencyMs : null,
      detail: { model: 'tested-model' },
    }))

  beforeEach(() => {
    client = { get: jest.fn() }
    query = {}
    for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'select', 'from'])
      query[method] = jest.fn().mockReturnValue(query)
    query.subQuery = jest.fn().mockReturnValue(query)
    query.getQuery = jest.fn().mockReturnValue('(SELECT MAX(latest.tested_at) FROM gw_test_records latest WHERE latest.channel_id = t.channel_id)')
    query.getMany = jest.fn().mockResolvedValue([])
    repo = { createQueryBuilder: jest.fn().mockReturnValue(query) }
    service = new ChannelService(client as any, {} as any, {} as any, repo as any, {} as any, {} as any)
  })

  it('uses the latest platform batch instead of upstream response time to distinguish outcomes', async () => {
    client.get.mockResolvedValue({ items: [
      { id: 1, response_time: 0, key: 'private-key' },
      { id: 2, response_time: 250 },
      { id: 3, response_time: 0 },
      { id: 4, response_time: 0 },
      { id: 5, response_time: 900 },
    ], total: 5 })
    query.getMany.mockResolvedValue([
      ...batch(2, { connectivity: 'pass', chat: 'fail', stream: 'skipped', usage: 'skipped', tools: 'skipped' }),
      ...batch(3, { connectivity: 'pass', chat: 'pass', stream: 'skipped', usage: 'skipped', tools: 'skipped' }),
      ...batch(4, { connectivity: 'pass' }),
      ...batch(5, { connectivity: 'pass', chat: 'pass', stream: 'fail', usage: 'skipped', tools: 'skipped' }),
    ])

    const result = await service.list({})

    expect(result.items.map(item => item.test_summary.status)).toEqual(['untested', 'fail', 'pass', 'incomplete', 'fail'])
    expect(result.items[0]).not.toHaveProperty('key')
    expect(result.items[0].test_summary).toMatchObject({ tested_at: null, latency_ms: null })
    expect(result.items[1].test_summary.latency_ms).toBeNull()
    expect(result.items[2].test_summary).toMatchObject({
      tested_at: testedAt.toISOString(),
      model: 'tested-model',
      latency_ms: 0,
    })
    expect(repo.createQueryBuilder).toHaveBeenCalledTimes(1)
    expect(query.getMany).toHaveBeenCalledTimes(1)
    expect(query.where).toHaveBeenCalledWith('t.channelId IN (:...channelIds)', { channelIds: [1, 2, 3, 4, 5] })
    expect(query.andWhere).toHaveBeenCalledWith(expect.stringContaining('MAX(latest.tested_at)'))
  })

  it('limits platform lookups to the displayed page after channel filters', async () => {
    client.get.mockResolvedValue({ items: [
      { id: 1, name: 'other', status: 1 },
      { id: 2, name: 'target first', status: 1 },
      { id: 3, name: 'target second', status: 1 },
    ], total: 3 })

    const result = await service.list({ name: 'target', page: 2, pageSize: 1 })

    expect(result.total).toBe(2)
    expect(result.items.map(item => item.id)).toEqual([3])
    expect(query.where).toHaveBeenCalledWith('t.channelId IN (:...channelIds)', { channelIds: [3] })
  })

  it('does not query platform records for an empty page', async () => {
    client.get.mockResolvedValue({ items: [], total: 0 })

    expect((await service.list({})).items).toEqual([])
    expect(repo.createQueryBuilder).not.toHaveBeenCalled()
  })
})
