import { ValidationPipe } from '@nestjs/common'
import { ConversationLogListDto } from './conversation-log.dto'
import { ConversationLogService } from './conversation-log.service'
import 'reflect-metadata'

jest.mock('../account/account.service', () => ({ GwAccountService: class {} }))
jest.mock('../lib/newapi-client.service', () => ({ NewapiClientService: class {} }))

describe('conversation request logs', () => {
  const scope = { uid: 10, canManage: false }
  const call = {
    id: 280,
    request_id: 'request-pro',
    user_id: 6,
    token_id: 7,
    model_name: 'deepseek-v4-pro',
    status_code: 200,
    created_at: 1794378457,
    result: 'success',
    capture_status: 'captured',
    attempt_count: 2,
    billing_status: 'settled',
    amount: 0.06045,
    quota_raw: '30225',
    prompt_tokens: 29705,
    completion_tokens: 104,
  }
  const payload = { ...call, request_body: '{"messages":[]}', response_body: '{"choices":[]}' }
  const charge = {
    request_id: 'request-pro',
    user_id: '6',
    token_id: '7',
    quota_raw: '30225',
    prompt_tokens: '29705',
    completion_tokens: '104',
  }
  let client: { get: jest.Mock }
  let accounts: { findBy: jest.Mock, find: jest.Mock }
  let accountService: { findByUserId: jest.Mock }
  let db: { query: jest.Mock }
  let requestLogs: { list: jest.Mock, captureGaps: jest.Mock }
  let users: { findBy: jest.Mock, find: jest.Mock }
  let service: ConversationLogService
  let query: ConversationLogListDto

  beforeEach(() => {
    query = new ConversationLogListDto()
    client = { get: jest.fn().mockResolvedValue(payload) }
    accounts = {
      findBy: jest.fn().mockResolvedValue([{ userId: 10, newapiUserId: 6, username: 'user' }]),
      find: jest.fn().mockResolvedValue([{ userId: 10, newapiUserId: 6 }, { userId: 11, newapiUserId: 7 }]),
    }
    accountService = { findByUserId: jest.fn().mockResolvedValue({ newapiUserId: 6 }) }
    db = { query: jest.fn().mockResolvedValue([charge]) }
    requestLogs = { list: jest.fn().mockResolvedValue({ items: [call], total: 1 }), captureGaps: jest.fn().mockResolvedValue([]) }
    users = { findBy: jest.fn().mockResolvedValue([{ id: 10, username: 'testuser02', nickname: '平台员工' }]), find: jest.fn().mockResolvedValue([{ id: 10 }]) }
    service = new ConversationLogService(client as any, accountService as any, accounts as any, db as any, requestLogs as any, users as any)
  })

  it('lists merged requests with settled precision, attempts and no payloads', async () => {
    const result = await service.list(query, scope)
    expect(result.items[0]).toMatchObject({ ...call, platform_user_id: 10, platform_username: '平台员工' })
    expect(result.items[0]).not.toHaveProperty('request_body')
    expect(result.items[0]).not.toHaveProperty('response_body')
    expect(requestLogs.list.mock.calls[0][0].userIds).toEqual([6])
    expect(client.get).not.toHaveBeenCalled()
  })

  it('ignores other user IDs for personal scope and restricts organization scope to platform accounts', async () => {
    Object.assign(query, { user_id: 99, platform_user_id: 99 })
    await service.list(query, scope)
    expect(requestLogs.list.mock.calls[0][0].userIds).toEqual([6])
    query = new ConversationLogListDto()
    await service.list(query, { ...scope, canManage: true })
    expect(requestLogs.list.mock.calls[1][0].userIds).toEqual([6, 7])
    query.user_id = 99
    await service.list(query, { ...scope, canManage: true })
    expect(requestLogs.list.mock.calls[2][0].userIds).toEqual([])
  })

  it('keeps zero settlement distinct from missing settlement', async () => {
    requestLogs.list.mockResolvedValueOnce({ items: [{ ...call, amount: 0, quota_raw: '0' }], total: 1 })
    expect((await service.list(query, scope)).items[0]).toMatchObject({ amount: 0, billing_status: 'settled' })
    requestLogs.list.mockResolvedValueOnce({ items: [{ ...call, amount: null, billing_status: 'missing' }], total: 1 })
    expect((await service.list(query, scope)).items[0]).toMatchObject({ amount: null, billing_status: 'missing' })
  })

  it('filters by fuzzy platform name for list and export while preserving the authorized scope', async () => {
    query.platform_username = ' 平台 '
    await service.list(query, { ...scope, canManage: true })
    await service.export(query, { ...scope, canManage: true })
    expect(users.find).toHaveBeenCalledWith(expect.objectContaining({ where: [
      { username: expect.objectContaining({ _type: 'ilike', _value: '%平台%' }) },
      { nickname: expect.objectContaining({ _type: 'ilike', _value: '%平台%' }) },
    ] }))
    for (const [filter] of requestLogs.list.mock.calls) expect(filter.userIds).toEqual([6])

    accounts.findBy.mockResolvedValue([{ userId: 11, newapiUserId: 7 }])
    await service.list(query, scope)
    expect(requestLogs.list.mock.calls.at(-1)[0].userIds).toEqual([])
    users.find.mockResolvedValue([])
    await service.list(query, { ...scope, canManage: true })
    expect(requestLogs.list.mock.calls.at(-1)[0].userIds).toEqual([])
  })

  it('keeps database failures visible instead of returning incomplete conversation-only counts', async () => {
    requestLogs.list.mockRejectedValue(new Error('database unavailable'))
    await expect(service.list(query, scope)).rejects.toThrow('database unavailable')
    await expect(service.export(query, scope)).rejects.toThrow('database unavailable')
  })

  it('checks collection gaps only for mapped platform accounts and tolerates monitoring outages', async () => {
    await service.checkCaptureCoverage()
    expect(requestLogs.captureGaps).toHaveBeenCalledWith([6, 7])
    requestLogs.captureGaps.mockRejectedValueOnce(new Error('unavailable'))
    await expect(service.checkCaptureCoverage()).resolves.toBeUndefined()
    await service.checkCaptureCoverage()
    expect(requestLogs.captureGaps).toHaveBeenCalledTimes(3)
  })

  it('reads payloads only after scoped metadata and retains unified billing', async () => {
    expect(await service.detail(280, scope)).toMatchObject({ amount: 0.06045, request_body: payload.request_body })
    expect(requestLogs.list.mock.calls[0][0]).toMatchObject({ userIds: [6], id: 280 })
    expect(client.get).toHaveBeenCalledWith('/api/conversation_log/280')
  })

  it('opens billing-only details without inventing a body or HTTP status', async () => {
    requestLogs.list.mockResolvedValue({ items: [{ ...call, id: -123, status_code: null, capture_status: 'missing' }], total: 1 })
    expect(await service.detail(-123, scope)).toMatchObject({
      id: -123,
      amount: 0.06045,
      status_code: null,
      request_body: null,
      response_body: null,
    })
    expect(client.get).not.toHaveBeenCalled()
  })

  it('rejects another user before retrieving payloads and checks upstream ownership again', async () => {
    requestLogs.list.mockResolvedValueOnce({ items: [], total: 0 })
    await expect(service.detail(280, scope)).rejects.toThrow('调用记录不存在或无权查看')
    expect(client.get).not.toHaveBeenCalled()
    client.get.mockResolvedValue({ ...payload, user_id: 99 })
    await expect(service.detail(280, scope)).rejects.toThrow('会话详情不存在')
  })

  it('exports matching request metadata and rejects an export over the limit', async () => {
    query.result = 'failure'
    expect((await service.export(query, scope)).items[0]).toMatchObject({ amount: 0.06045 })
    expect(requestLogs.list.mock.calls[0]).toEqual([expect.objectContaining({ result: 'failure', userIds: [6] }), 1, 5001])
    requestLogs.list.mockResolvedValueOnce({ items: [], total: 5001 })
    await expect(service.export(query, scope)).rejects.toThrow('超过 5000 条')
  })

  it.each([
    ['true', true],
    ['false', false],
    ['1', true],
    ['0', false],
    [true, true],
    [false, false],
  ])('passes validated stream=%s to merged list and export', async (input, expected) => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true, transformOptions: { enableImplicitConversion: true } })
    const dto = await pipe.transform({ is_stream: input }, { type: 'query', metatype: ConversationLogListDto })
    await service.list(dto, scope)
    await service.export(dto, scope)
    for (const [filter] of requestLogs.list.mock.calls)
      expect(filter).toMatchObject({ is_stream: expected, userIds: [6] })
  })

  it.each(['invalid', '', ['true', 'false']])('rejects an invalid stream filter: %s', async (input) => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true, transformOptions: { enableImplicitConversion: true } })
    await expect(pipe.transform({ is_stream: input }, { type: 'query', metatype: ConversationLogListDto })).rejects.toThrow()
  })

  it('includes trace billing only for the anchor user and key', async () => {
    client.get.mockResolvedValueOnce(payload).mockResolvedValueOnce([payload, { ...payload, id: 281, user_id: 99 }])
    const result = await service.trace(280)
    expect(result).toHaveLength(1)
    expect(result[0].turns).toHaveLength(1)
    expect(result[0].turns[0]).toMatchObject({ amount: 0.06045, request_body: payload.request_body })
    db.query.mockResolvedValueOnce([{ ...charge, token_id: '99' }])
    client.get.mockResolvedValueOnce(payload).mockResolvedValueOnce([payload])
    expect((await service.trace(280))[0].turns[0]).toMatchObject({ amount: null, billing_status: 'missing' })
  })
})
