import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from 'dotenv'
import { Client } from 'pg'
import { GatewayRequestLogService } from './gateway-request-log.service'

describe('gateway request log query boundaries', () => {
  const db = { query: jest.fn() }
  const service = new GatewayRequestLogService(db as any)

  it('does not query without authorized accounts', async () => {
    expect(await service.list({ userIds: [] })).toEqual({ items: [], total: 0 })
    expect(await service.aggregate([], 1, 2)).toEqual([])
    expect(db.query).not.toHaveBeenCalled()
  })

  it('rejects invalid ranges and IDs before accessing the database', async () => {
    for (const [start, end] of [[2, 1], [-1, 2], [Number.NaN, 1]])
      await expect(service.list({ userIds: [6], start, end })).rejects.toThrow('时间范围')
    await expect(service.list({ userIds: [6], id: 0 })).rejects.toThrow('记录 ID')
    expect(db.query).not.toHaveBeenCalled()
  })

  it('queries all dates without removing the authorized account boundary', async () => {
    db.query.mockResolvedValue([])
    await service.aggregate([6])
    const [sql, params] = db.query.mock.calls.at(-1)!
    expect(params).toEqual([[6]])
    expect(sql).toContain('l.user_id = ANY($1::bigint[])')
    expect(sql).toContain('c.user_id = ANY($1::bigint[])')
    expect(sql).not.toContain('created_at BETWEEN')
  })

  it('rejects an incomplete selected range', async () => {
    await expect(service.list({ userIds: [6], start: 1 })).rejects.toThrow('时间范围')
    await expect(service.list({ userIds: [6], end: 2 })).rejects.toThrow('时间范围')
  })

  it('uses separate equijoins for request IDs and legacy IDs and matches the manual SQL', async () => {
    db.query.mockResolvedValue([])
    await service.list({ userIds: [6] })
    const [sql] = db.query.mock.calls.at(-1)!
    const normalize = (statement: string) => statement.trim().replace(/\s+/g, ' ')
    expect(normalize(sql)).toContain('AND k.legacy_id = 0 AND l.request_id = k.request_id')
    expect(normalize(sql)).toContain('AND k.legacy_id <> 0 AND k.legacy_id = -l.id')
    expect(normalize(sql)).toContain('AND k.legacy_id = 0 AND c.request_id = k.request_id')
    expect(normalize(sql)).toContain('AND k.legacy_id <> 0 AND k.legacy_id = c.id')
    const file = readFileSync(resolve(__dirname, '../../../../scripts/gateway-request-log-page.sql'), 'utf8')
    const manualSql = file.match(/PREPARE gateway_request_log_page\(bigint\[\], integer, integer\) AS\s+([\s\S]+?);\r?\n/)?.[1]
    expect(normalize(manualSql ?? '')).toBe(normalize(sql))
  })
})

// Opt in: GATEWAY_STATS_PG_TEST=1 node node_modules/jest/bin/jest.js --runInBand gateway-request-log
// SQL runs against session-local pg_temp fixtures only; rollback removes all test data.
const pgDescribe = process.env.GATEWAY_STATS_PG_TEST === '1' ? describe : describe.skip
pgDescribe('Gateway request logs on PostgreSQL temporary fixtures', () => {
  let client: Client
  let connected = false
  let service: GatewayRequestLogService
  const start = Date.parse('2026-11-07T00:00:00+08:00') / 1000
  const end = Date.parse('2026-11-13T23:59:59+08:00') / 1000

  beforeAll(async () => {
    config({ path: ['.env.local', '.env.development', '.env'] })
    const e = process.env
    client = new Client({
      host: e.NEWAPI_DB_HOST || e.DB_HOST,
      port: Number(e.NEWAPI_DB_PORT || e.DB_PORT || 5432),
      database: e.NEWAPI_DB_DATABASE || 'newapi',
      user: e.NEWAPI_DB_USERNAME || e.DB_USERNAME,
      password: e.NEWAPI_DB_PASSWORD || e.DB_PASSWORD,
      connectionTimeoutMillis: 8000,
    })
    await client.connect()
    connected = true
    await client.query('BEGIN')
    await client.query('SET LOCAL search_path = pg_temp')
    await client.query(`CREATE TEMP TABLE logs (
      id bigint PRIMARY KEY, user_id bigint, token_id bigint DEFAULT 7, request_id text DEFAULT '',
      created_at bigint, type bigint, model_name text DEFAULT 'model-a', token_name text DEFAULT 'key',
      content text DEFAULT '', is_stream boolean DEFAULT true, use_time bigint DEFAULT 2,
      ip text DEFAULT '', quota bigint DEFAULT 0, prompt_tokens bigint DEFAULT 0,
      completion_tokens bigint DEFAULT 0, other text DEFAULT '{}'
    ) ON COMMIT DROP`)
    await client.query(`CREATE TEMP TABLE conversation_logs (
      id bigint PRIMARY KEY, user_id bigint, token_id bigint DEFAULT 7, request_id text DEFAULT '',
      created_at bigint, model_name text DEFAULT 'model-a', token_name text DEFAULT 'key',
      conversation_id text DEFAULT '', status_code bigint DEFAULT 200, is_stream boolean DEFAULT true,
      finish_reason text DEFAULT '', ip text DEFAULT '', relay_format text DEFAULT 'openai',
      use_time bigint DEFAULT 1500, request_body text DEFAULT 'private', response_body text DEFAULT 'private'
    ) ON COMMIT DROP`)
    await client.query('CREATE TEMP TABLE options (key text, value text) ON COMMIT DROP')
    await client.query('INSERT INTO options VALUES (\'ConversationLogEnabled\', \'true\')')
    service = new GatewayRequestLogService({ query: async (sql: string, params: any[]) => (await client.query(sql, params)).rows } as any)
  }, 20000)

  afterAll(async () => {
    if (connected) {
      try {
        await client.query('ROLLBACK')
      }
      finally { await client.end() }
    }
  })

  it('reconciles retries, historical gaps, conversation-only failures and tenant/key isolation', async () => {
    await client.query(`INSERT INTO logs(id,user_id,request_id,created_at,type,quota,prompt_tokens) VALUES
      (1,6,'retried',$1-2,5,0,0), (2,6,'retried',$1+1,2,30225,10),
      (3,6,'uncaptured',$1+2,2,0,12), (4,6,'error-only',$1+3,5,0,0),
      (5,6,'',$1+4,2,1,1), (6,6,'',$1+5,2,2,2),
      (7,99,'retried',$1+1,2,999999,999), (8,6,'test',$1+6,2,999999,999)`, [start])
    await client.query('UPDATE logs SET content=\'Model test\' WHERE id=8')
    await client.query(`UPDATE logs SET other='{"status_code":500,"error_code":"do_request_failed","request_path":"/v1/chat/completions"}' WHERE id=4`)
    await client.query(`UPDATE logs SET other='{"request_path":"/v1/chat/completions"}' WHERE id=3`)
    await client.query(`INSERT INTO logs(id,user_id,token_id,request_id,created_at,type,quota)
      VALUES (9,6,8,'retried',$1+1,2,100)`, [start])
    await client.query(`INSERT INTO conversation_logs(id,user_id,request_id,created_at,status_code,is_stream) VALUES
      (1,6,'retried',$1+1,200,true), (2,6,'retried',$1+1,200,true),
      (3,6,'denied',$1+7,403,false), (4,6,'unknown',$1+8,0,false),
      (5,6,'test',$1+6,200,true)`, [start])
    const filter = { userIds: [6], start, end }
    const data = await service.list(filter, 1, 100)
    expect(data.total).toBe(8)
    expect(data.items.filter(row => row.result === 'success')).toHaveLength(5)
    expect(data.items.filter(row => row.result === 'failure')).toHaveLength(2)
    expect(data.items.filter(row => row.result === 'unknown')).toHaveLength(1)
    const retried = data.items.find(row => row.request_id === 'retried' && row.token_id === 7)!
    expect(retried).toMatchObject({ id: 2, attempt_count: 2, result: 'success', amount: 0.06045, prompt_tokens: 10 })
    expect(retried).not.toHaveProperty('request_body')
    expect(retried).not.toHaveProperty('error_other')
    expect(data.items.find(row => row.request_id === 'uncaptured')).toMatchObject({
      id: -3,
      amount: 0,
      capture_status: 'missing',
      status_code: null,
      billing_status: 'settled',
    })
    expect(data.items.find(row => row.request_id === 'error-only')).toMatchObject({
      upstream_status_code: 500,
      error_code: 'do_request_failed',
      status_code: null,
    })
    expect(data.items.filter(row => !row.request_id)).toHaveLength(2)
    const aggregates = await service.aggregate([6], start, end)
    expect(aggregates.reduce((n, row) => n + row.cnt, 0)).toBe(data.total)
    expect(aggregates.reduce((n, row) => n + row.ok_cnt, 0)).toBe(5)
    expect(aggregates.reduce((n, row) => n + row.fail_cnt, 0)).toBe(2)
    expect(aggregates.reduce((n, row) => n + row.unknown_cnt, 0)).toBe(1)
    expect(aggregates.reduce((n, row) => n + row.attempt_cnt, 0)).toBe(9)
    expect(aggregates.reduce((n, row) => n + Number(row.quota_raw), 0)).toBe(30328)
    expect((await service.list({ ...filter, result: 'failure' })).total).toBe(2)
    expect((await service.list({ ...filter, result: 'unknown' })).total).toBe(1)
    expect((await service.list({ ...filter, is_stream: false })).total).toBe(2)
    expect((await service.list({ ...filter, request_id: 'retried' })).total).toBe(2)
    expect((await service.list({ ...filter, model_name: 'model-a\' OR true --' })).total).toBe(0)
    expect((await service.list({ userIds: [99], id: -3 })).total).toBe(0)
    expect((await service.list({ userIds: [6], id: -3 })).items[0].capture_status).toBe('missing')
    expect((await service.list({ ...filter }, 99, 10))).toEqual({ items: [], total: 8 })
    // The retry began before this range; it belongs only to the final-completion day.
    expect((await service.list({ userIds: [6], start: start - 86400, end: start - 1 })).total).toBe(0)
    expect(await service.captureGaps([6], start + 800)).toEqual([{ model: 'model-a', missing: 2 }])
    await client.query('UPDATE options SET value=\'false\'')
    expect(await service.captureGaps([6], start + 800)).toEqual([])

    // Unfiltered entry includes historical records older than 31 days.
    await client.query(`INSERT INTO logs(id,user_id,request_id,created_at,type,quota)
      VALUES (100,6,'historical',$1,2,10)`, [start - 60 * 86400])
    const allDates = await service.list({ userIds: [6] }, 1, 100)
    expect(allDates.total).toBe(9)
    expect(allDates.items.some(row => row.request_id === 'historical')).toBe(true)
    expect(allDates.items.every(row => row.user_id === 6)).toBe(true)
    expect((await service.list(filter)).total).toBe(8)
    const allAggregates = await service.aggregate([6])
    expect(allAggregates.reduce((n, row) => n + row.cnt, 0)).toBe(9)
  })

  it('keeps null and empty request IDs separate across tables with the same raw ID', async () => {
    await client.query(`INSERT INTO logs(id, user_id, token_id, request_id, created_at, type, quota) VALUES
      (70,61,NULL,NULL,$1+1,2,500000), (71,61,7,'',$1+2,2,1000000)`, [start])
    await client.query(`INSERT INTO conversation_logs(id, user_id, token_id, request_id, created_at, status_code) VALUES
      (70,61,0,'',$1+3,403), (71,61,7,NULL,$1+4,200)`, [start])

    const data = await service.list({ userIds: [61] }, 1, 10)
    expect(data.total).toBe(4)
    expect(data.items.map(row => [row.id, row.request_id, row.capture_status, row.amount])).toEqual([
      [71, '', 'captured', null],
      [70, '', 'captured', null],
      [-71, '', 'missing', 2],
      [-70, '', 'missing', 1],
    ])
    expect((await service.list({ userIds: [61], id: -70 })).items[0].id).toBe(-70)
    expect((await service.list({ userIds: [61], id: 70 })).items[0].id).toBe(70)
  })
})
