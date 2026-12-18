import axios from 'axios'
import { channelPublication } from '../channel/channel-models'
import { ChannelService } from '../channel/channel.service'
import { GwModelGrantEntity } from '../entities/gw-model-grant.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { ModelService } from './model.service'

jest.mock('../key/gw-converge.service', () => ({ GwConvergeService: class {} }))
jest.mock('../audit/gateway-audit.service', () => ({ GatewayAuditService: class {} }))
jest.mock('../lib/newapi-client.service', () => ({ NewapiClientService: class {} }))
jest.mock('~/modules/system/log/services/operation-log.service', () => ({ OperationLogService: class {} }))
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }))

describe('model catalog channel status', () => {
  function fixture(channels: any[] | Error) {
    const model = { id: 8, displayName: 'deepseek-v4-pro', channelIds: [4, 5, 6, 7], upstreamMap: {} }
    const query: any = { getManyAndCount: jest.fn().mockResolvedValue([[model], 1]) }
    for (const method of ['orderBy', 'where', 'skip', 'take'])
      query[method] = jest.fn().mockReturnValue(query)
    const client = { get: jest.fn(async (url: string) => {
      if (url === '/api/channel/') {
        if (channels instanceof Error)
          throw channels
        return { items: channels, total: channels.length }
      }
      throw new Error('billing unavailable')
    }) }
    const service = new ModelService(client as any, { createQueryBuilder: () => query } as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    return { service }
  }

  it('preserves enabled, manual and automatic disabled status on every channel', async () => {
    const { service } = fixture([
      { id: 4, name: 'primary', status: 1 },
      { id: 5, name: 'manual', status: 2 },
      { id: 6, name: 'automatic', status: 3 },
    ])

    const result = await service.list({})

    expect(result.items[0]).toHaveProperty('channels', [
      { id: 4, name: 'primary', status: 1 },
      { id: 5, name: 'manual', status: 2 },
      { id: 6, name: 'automatic', status: 3 },
      { id: 7, name: '#7', status: null },
    ])
    expect(result.items[0].channel_names).toEqual(['primary', 'manual', 'automatic', '#7'])
  })

  it('reports unknown channel status if channel lookup fails instead of implying enabled', async () => {
    const { service } = fixture(new Error('channel service unavailable'))

    const result = await service.list({})

    expect(result.items[0]).toHaveProperty('channels', [4, 5, 6, 7].map(id => ({ id, name: `#${id}`, status: null })))
  })
})

describe('model removal and grant lifecycle', () => {
  function fixture(channelIds = [4]) {
    const model = { id: 8, displayName: 'deepseek-flash', channelIds, upstreamMap: { 4: 'flash', 5: 'flash' } }
    const query: any = { where: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([model]) }
    const repository = { createQueryBuilder: () => query, save: jest.fn() }
    const manager = { update: jest.fn().mockResolvedValue({ affected: 2 }), delete: jest.fn() }
    const dataSource = { transaction: jest.fn(fn => fn(manager)) }
    const audit = { record: jest.fn() }
    const converge = { enqueueAllActive: jest.fn() }
    const service = new ModelService({} as any, repository as any, dataSource as any, {} as any, audit as any, converge as any, {} as any)
    return { service, manager, dataSource, audit, converge, repository }
  }

  it.each(['sync', 'unbind'])('revokes user and role grants when the last provider disappears via %s', async (path) => {
    const f = fixture()
    if (path === 'sync')
      await f.service.syncFromChannel(4, [], {}, 1)
    else await f.service.unbindChannel(4, 1)
    expect(f.dataSource.transaction).toHaveBeenCalledTimes(1)
    expect(f.manager.update).toHaveBeenCalledWith(GwModelGrantEntity, { modelId: 8, status: 'active' }, { status: 'revoked' })
    expect(f.manager.delete).toHaveBeenCalledWith(GwModelEntity, 8)
    expect(f.converge.enqueueAllActive).toHaveBeenCalledTimes(1)
    expect(f.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'delete', afterData: { revokedGrants: 2 } }))
  })

  it.each(['sync', 'unbind'])('preserves grants when another provider remains via %s', async (path) => {
    const f = fixture([4, 5])
    if (path === 'sync')
      await f.service.syncFromChannel(4, [], {}, 1)
    else await f.service.unbindChannel(4, 1)
    expect(f.dataSource.transaction).not.toHaveBeenCalled()
    expect(f.repository.save).toHaveBeenCalledWith(expect.objectContaining({ channelIds: [5] }))
  })

  it('does not delete the model or enqueue convergence when grant revocation fails', async () => {
    const f = fixture()
    f.manager.update.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(f.service.unbindChannel(4, 1)).rejects.toThrow('database unavailable')
    expect(f.manager.delete).not.toHaveBeenCalled()
    expect(f.converge.enqueueAllActive).not.toHaveBeenCalled()
  })

  it('records the channel name before deletion and retains it in the audit snapshot', async () => {
    const f = fixture()
    await f.service.unbindChannel(4, 1, '企业 DeepSeek')
    expect(f.audit.record).toHaveBeenCalledWith(expect.objectContaining({
      summary: '删除渠道「企业 DeepSeek」后移除模型 deepseek-flash',
      beforeData: expect.objectContaining({ channelNames: { 4: '企业 DeepSeek' } }),
    }))
  })
})

describe('channel aliases, catalog and model pricing', () => {
  const mapping = { 'v4-pro': 'deepseek-v4-pro' }
  function fixture() {
    const rows: any[] = []
    const options: Record<string, any> = { USDExchangeRate: 1, SelfUseModeEnabled: true }
    const prices: Record<string, Record<string, any>> = {}
    const builtinPrices: Record<string, Record<string, any>> = {}
    const channel: any = { id: 4, name: 'test-channel', type: 1, models: 'deepseek-v4-pro', model_mapping: '{}', base_url: 'https://provider.example', status: 1 }
    const repository: any = {
      createQueryBuilder: () => ({ where: jest.fn().mockReturnThis(), getMany: async () => [...rows] }),
      findOneBy: async (where: any) => rows.find(m => Object.entries(where).every(([k, v]) => m[k] === v)),
      create: (value: any) => value,
      save: async (value: any) => {
        if (!value.id) {
          value.id = rows.length + 1
          rows.push(value)
        }
        else {
          Object.assign(rows.find(m => m.id === value.id), value)
        }
        return value
      },
      update: jest.fn(async (id: number, value: any) => Object.assign(rows.find(m => m.id === id), value)),
    }
    const configuredPricing = (name: string) => ({
      ...Object.fromEntries(Object.entries(builtinPrices[name] ?? {}).filter(([key]) => ['ModelRatio', 'ModelPrice'].includes(key))),
      ...prices[name],
    })
    const version = (name: string) => JSON.stringify(configuredPricing(name))
    const entry = (name: string) => ({
      model_name: name,
      version: version(name),
      configured: configuredPricing(name),
      effective: { ...(options.SelfUseModeEnabled ? { ModelRatio: 37.5 } : {}), ...builtinPrices[name], ...prices[name] },
    })
    const client: any = {
      get: jest.fn(async (url: string, params?: any) => {
        if (url === '/api/option/')
          return Object.entries(options).map(([key, value]) => ({ key, value: JSON.stringify(value) }))
        if (url === '/api/option/model_pricing') {
          const ratios = Object.fromEntries(Object.entries({ ...builtinPrices, ...prices }).filter(([, value]) => typeof value.ModelRatio === 'number').map(([name, value]) => [name, value.ModelRatio]))
          return { entries: (params?.model ? [params.model] : Object.keys(prices)).map(entry), options: { ModelRatio: JSON.stringify(ratios) } }
        }
        if (url === '/api/channel/')
          return { items: [channel], total: 1 }
        return { ...channel }
      }),
      post: jest.fn(async (_url: string, body: any) => {
        Object.assign(channel, body.channel)
        return { id: 4 }
      }),
      put: jest.fn(async (url: string, body: any) => {
        if (url === '/api/option/')
          options[body.key] = JSON.parse(body.value)
        else Object.assign(channel, body)
      }),
      delete: jest.fn().mockResolvedValue(undefined),
      patch: jest.fn(async (_url: string, body: any) => {
        for (const change of body.changes) {
          if (change.expected_version !== version(change.model_name))
            throw new Error('model pricing changed; reload before saving')
          prices[change.model_name] = { ...change.pricing }
        }
      }),
    }
    const manager = { update: jest.fn().mockResolvedValue({ affected: 2 }), delete: jest.fn(async (_entity, id) => rows.splice(rows.findIndex(m => m.id === id), 1)) }
    const dataSource: any = { transaction: jest.fn(fn => fn(manager)) }
    const audit: any = { record: jest.fn() }
    const log: any = { create: jest.fn() }
    const converge: any = { enqueueAllActive: jest.fn() }
    const newapiDb: any = { query: async (_sql: string, [option, name]: string[]) => [{ configured: typeof prices[name]?.[option] === 'number' }] }
    const models = new ModelService(client, repository, dataSource, log, audit, converge, newapiDb)
    const channels = new ChannelService(client, models, repository, {} as any, log, audit)
    return { rows, options, prices, builtinPrices, channel, models, channels, client, repository, manager, entry }
  }

  it('publishes and prices the alias in both the channel and catalog when only its upstream was selected', async () => {
    const f = fixture()
    await f.channels.update(4, { models: 'deepseek-v4-pro', model_mapping: JSON.stringify(mapping), test_model: 'deepseek-v4-pro' } as any, 1)
    expect(f.channel.models).toBe('v4-pro')
    expect(f.channel.test_model).toBe('v4-pro')
    expect(f.rows).toEqual([expect.objectContaining({ displayName: 'v4-pro', upstreamMap: { 4: 'deepseek-v4-pro' } })])
    expect(Object.keys(f.prices)).toEqual(['v4-pro'])
    await f.models.updatePrice(f.rows[0].id, { input_yuan: 3, output_yuan: 9 }, 1)
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 3 + c * 9)')
  })

  it('creates a channel from mapping rows without requiring the alias in a second input', async () => {
    const f = fixture()
    await f.channels.create({ name: 'test', base_url: 'https://provider.example', key: 'placeholder', model_mapping: JSON.stringify(mapping) } as any, 1)
    expect(f.channel.models).toBe('v4-pro')
    expect(f.rows.map(m => m.displayName)).toEqual(['v4-pro'])
  })

  it('resolves chains to the final upstream and does not publish internal redirect names', async () => {
    const f = fixture()
    await f.channels.update(4, { models: 'deepseek-v4-pro,other', model_mapping: JSON.stringify({ 'v4-pro': 'middle', 'middle': 'deepseek-v4-pro' }) } as any, 1)
    expect(f.channel.models.split(',').sort()).toEqual(['other', 'v4-pro'])
    expect(f.rows.find(m => m.displayName === 'v4-pro').upstreamMap['4']).toBe('deepseek-v4-pro')
  })

  it.each(['{', '[]', '{"a":42}', '{"a":" "}', '{"a":"b","b":"a"}', '{" a ":"b","a":"c"}'])('rejects invalid mapping %s before saving the channel', async (model_mapping) => {
    const f = fixture()
    await expect(f.channels.update(4, { model_mapping } as any, 1)).rejects.toThrow()
    expect(f.client.put).not.toHaveBeenCalled()
    expect(f.rows).toEqual([])
  })

  it('tests the draft alias using the final upstream name', async () => {
    const f = fixture()
    ;(axios.post as jest.Mock).mockResolvedValue({ data: { choices: [] } })
    const result = await f.channels.testRemote({ base_url: f.channel.base_url, key: 'placeholder', model: 'v4-pro', model_mapping: JSON.stringify(mapping) } as any)
    expect((axios.post as jest.Mock).mock.calls.at(-1)[1].model).toBe('deepseek-v4-pro')
    expect(result).toEqual(expect.objectContaining({ model: 'v4-pro', upstream_model: 'deepseek-v4-pro', ok: true }))
  })

  it('preserves existing upstream-engine prices when creating or reimporting a catalog entry', async () => {
    const f = fixture()
    f.prices['v4-pro'] = { 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("base", p * 7 + c * 21)' }
    await f.models.syncFromChannel(4, ['v4-pro'], mapping, 1)
    expect(f.client.patch).not.toHaveBeenCalled()
    expect(f.rows[0].price).toEqual(expect.objectContaining({ input_yuan: 7, output_yuan: 21 }))
  })

  it('writes the platform default for a new model with only an engine-provided expression', async () => {
    const f = fixture()
    f.builtinPrices['deepseek-v4-flash'] = { 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("peak", p * 0.3 + cr * 0.006 + c * 1.2)' }

    await f.models.syncFromChannel(4, ['deepseek-v4-flash'], {}, 1)

    expect(f.prices['deepseek-v4-flash']['billing_setting.billing_expr']).toBe('tier("base", p * 2 + c * 10)')
    expect(f.rows[0].price).toMatchObject({ input_yuan: 2, output_yuan: 10 })
  })

  it('reports a sync failure when only the built-in expression remains after a write failure', async () => {
    const f = fixture()
    f.builtinPrices['deepseek-v4-flash'] = { 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("peak", p * 0.3 + cr * 0.006 + c * 1.2)' }
    f.client.patch.mockRejectedValueOnce(new Error('pricing write failed'))

    const result = await f.models.syncFromChannel(4, ['deepseek-v4-flash'], {}, 1)

    expect(result).toMatchObject({ created: 0, failures: [{ model: 'deepseek-v4-flash', message: 'pricing write failed' }] })
    expect(f.rows).toHaveLength(0)
  })

  it.each([{ ModelRatio: 5 }, { ModelPrice: 0.25 }])('replaces a legacy engine default %j on first publication', async (legacyDefault) => {
    const f = fixture()
    f.builtinPrices['v4-pro'] = legacyDefault

    await f.models.syncFromChannel(4, ['v4-pro'], mapping, 1)

    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 2 + c * 10)')
    expect(f.rows[0].price).toMatchObject({ input_yuan: 2, output_yuan: 10 })
  })

  it('repairs missing engine pricing for an existing alias when saving its channel', async () => {
    const f = fixture()
    f.rows.push({ id: 80, displayName: 'v4-pro', channelIds: [4], upstreamMap: { 4: 'deepseek-v4-pro' }, price: { input_yuan: 7, output_yuan: 21 } })

    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)

    expect((await f.models.detail(80)).price).toMatchObject({ input_yuan: 2, output_yuan: 10, mode: 'tiered' })
    expect(f.rows[0].price).toMatchObject({ input_yuan: 2, output_yuan: 10, synced_at: expect.any(String) })
    expect(f.channel.status).toBe(1)
  })

  it('preserves a price set by another administrator during default initialization', async () => {
    const f = fixture()
    f.client.patch.mockImplementationOnce(async () => {
      f.prices['v4-pro'] = { 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("base", p * 7 + c * 21)' }
      throw new Error('model pricing changed; reload before saving')
    })

    await f.channels.create({ name: 'test', base_url: 'https://provider.example', key: 'placeholder', model_mapping: JSON.stringify(mapping) } as any, 1)

    expect(f.rows[0].price).toMatchObject({ input_yuan: 7, output_yuan: 21 })
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 7 + c * 21)')
  })

  it('updates distinct models atomically without replacing global option maps', async () => {
    const f = fixture()
    await Promise.all([f.models.writePricing('v4-pro', { input_yuan: 3, output_yuan: 9 }), f.models.writePricing('other-alias', { input_yuan: 4, output_yuan: 12 })])
    expect(Object.keys(f.prices).sort()).toEqual(['other-alias', 'v4-pro'])
    expect(f.client.put).not.toHaveBeenCalled()
    expect(f.client.patch).toHaveBeenCalledTimes(2)
  })

  it('reports the actual price read back after a concurrent administrator update', async () => {
    const f = fixture()
    f.client.patch.mockImplementationOnce(async () => {
      f.prices['v4-pro'] = { 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("base", p * 7 + c * 21)' }
    })

    const saved = await f.models.writePricing('v4-pro', { input_yuan: 2, output_yuan: 10 })

    expect(saved).toMatchObject({ input_yuan: 7, output_yuan: 21, expr: 'tier("base", p * 7 + c * 21)' })
  })

  it('uses the current exchange rate, accepts free pricing and rejects stale model versions', async () => {
    const f = fixture()
    f.options.USDExchangeRate = 7
    await f.models.writePricing('v4-pro', { input_yuan: 7, output_yuan: 14 })
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 1 + c * 2)')
    await f.models.syncFromChannel(4, ['v4-pro'], mapping, 1)
    const oldVersion = f.entry('v4-pro').version
    await f.models.updatePrice(f.rows[0].id, { input_yuan: 0, output_yuan: 0 }, 1)
    await expect(f.models.updatePrice(f.rows[0].id, { input_yuan: 1, expected_version: oldVersion } as any, 1)).rejects.toThrow()
    expect((await f.models.detail(f.rows[0].id)).price).toEqual(expect.objectContaining({ input_yuan: 0, output_yuan: 0 }))
  })

  it('keeps one alias and price when another channel supplies a different upstream model', async () => {
    const f = fixture()
    await f.models.syncFromChannel(4, ['v4-pro'], mapping, 1)
    await f.models.updatePrice(f.rows[0].id, { input_yuan: 3, output_yuan: 9 }, 1)
    await f.models.syncFromChannel(5, ['v4-pro'], { 'v4-pro': 'backup-v4' }, 1)
    expect(f.rows).toHaveLength(1)
    expect(f.rows[0]).toEqual(expect.objectContaining({ channelIds: [4, 5], upstreamMap: { 4: 'deepseek-v4-pro', 5: 'backup-v4' } }))
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 3 + c * 9)')
  })

  it('repairs existing mappings across every channel page before catalog synchronization', async () => {
    const f = fixture()
    const originalGet = f.client.get.getMockImplementation()
    const stored = [{ ...f.channel, model_mapping: JSON.stringify(mapping) }, { ...f.channel, id: 5, models: 'backup', model_mapping: '{"other":"backup"}' }]
    f.client.get.mockImplementation(async (url: string, params?: any) => {
      if (url === '/api/channel/')
        return { items: [stored[params.p - 1]].filter(Boolean), total: 2 }
      if (url.startsWith('/api/channel/'))
        return { ...stored.find(c => url.endsWith(`/${c.id}`)) }
      return originalGet(url, params)
    })
    const sync = jest.spyOn(f.models, 'syncFromChannel').mockResolvedValue({ created: 1, removed: 0, skipped: 0, updated: 0 })
    expect(await f.channels.reconcileModels(0, 'system')).toEqual({ channels: 2, synced: 2, failed: 0 })
    expect(f.client.put.mock.calls.map(([, payload]) => payload.models)).toEqual(['v4-pro', 'other'])
    expect(sync.mock.calls.map(([, models]) => models)).toEqual([['v4-pro'], ['other']])
    await f.channels.reconcilePeriodically()
    expect(sync).toHaveBeenCalledTimes(4)
  })

  it('retains the old catalog when price initialization fails, then repairs on retry', async () => {
    const f = fixture()
    f.rows.push({ id: 80, displayName: 'deepseek-v4-pro', channelIds: [4], upstreamMap: { 4: 'deepseek-v4-pro' } })
    f.client.patch.mockRejectedValueOnce(new Error('pricing unavailable'))
    await expect(f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)).resolves.toMatchObject({
      model_sync: { status: 'incomplete', failures: [{ model: 'v4-pro', message: 'pricing unavailable' }] },
    })
    expect(f.rows.map(m => m.displayName)).toEqual(['deepseek-v4-pro'])
    expect(f.manager.delete).not.toHaveBeenCalled()
    expect(f.channel.models).toBe('v4-pro')
    expect(await f.channels.reconcileModels(0, 'system')).toEqual({ channels: 1, synced: 1, failed: 0 })
    expect(f.rows.map(m => m.displayName)).toEqual(['v4-pro'])
    expect(f.rows[0].price.input_yuan).toBe(2)
  })

  it('reports a saved channel and partial pricing failure while continuing other models', async () => {
    const f = fixture()
    f.client.patch.mockRejectedValueOnce(new Error('pricing unavailable'))

    const result = await f.channels.create({ name: 'test', base_url: 'https://provider.example', key: 'placeholder', model_mapping: '{"v4-pro":"upstream-1","v4-backup":"upstream-2"}', status: 2 } as any, 1)

    expect(result).toMatchObject({ id: 4, model_sync: { status: 'incomplete', failures: [{ model: 'v4-pro', message: 'pricing unavailable' }] } })
    expect(f.rows.map(m => m.displayName)).toEqual(['v4-backup'])
    expect(f.channel.status).toBe(2)
    expect(await f.channels.reconcileModels(0, 'system')).toEqual({ channels: 1, synced: 1, failed: 0 })
    expect(f.rows.map(m => m.displayName).sort()).toEqual(['v4-backup', 'v4-pro'])
  })

  it.each([
    [{ 'billing_setting.billing_mode': 'tiered_expr', 'billing_setting.billing_expr': 'tier("base", p * 2 + c * 3) + tier("extra", p * 4)' }, { mode: 'expression' }],
    [{ ModelPrice: 0.05 }, { mode: 'per_call', per_request_yuan: 0.35 }],
    [{ ModelPrice: 0 }, { mode: 'per_call', per_request_yuan: 0 }],
    [{ ModelRatio: 0 }, { mode: 'ratio', input_yuan: 0, output_yuan: 0 }],
    [{ ModelRatio: 37.5 }, { mode: 'ratio', input_yuan: 525, output_yuan: 525 }],
    [{ ModelRatio: 2, CompletionRatio: 3 }, { mode: 'ratio', input_yuan: 28, output_yuan: 84 }],
  ])('preserves and accurately displays engine billing configuration %j', async (configured, expected) => {
    const f = fixture()
    f.options.USDExchangeRate = 7
    f.prices['v4-pro'] = configured
    await f.models.syncFromChannel(4, ['v4-pro'], mapping, 1)
    expect(f.client.patch).not.toHaveBeenCalled()
    expect((await f.models.detail(f.rows[0].id)).price).toEqual(expect.objectContaining(expected))
  })

  it('allows intentionally publishing both the alias and a direct upstream using a self-map', () => {
    const publication = channelPublication(['deepseek-v4-pro', 'other'], { ...mapping, 'deepseek-v4-pro': 'deepseek-v4-pro' })
    expect(publication.names).toEqual(['deepseek-v4-pro', 'other', 'v4-pro'])
    expect(publication.resolve('deepseek-v4-pro')).toBe('deepseek-v4-pro')
  })

  it('clears a removed implicit test model but rejects an explicitly invalid selection', async () => {
    const f = fixture()
    f.channel.test_model = 'retired-model'
    await f.channels.update(4, { models: 'v4-pro', model_mapping: JSON.stringify(mapping) } as any, 1)
    expect(f.channel.test_model).toBe('')
    f.client.put.mockClear()
    await expect(f.channels.update(4, { test_model: 'unpublished' } as any, 1)).rejects.toThrow()
    expect(f.client.put).not.toHaveBeenCalled()
  })

  it('renames the public identity without retaining an unmapped old alias or moving its price and grants', async () => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)
    await f.models.updatePrice(f.rows[0].id, { input_yuan: 7, output_yuan: 21 }, 1)
    const oldId = f.rows[0].id
    await f.channels.update(4, { model_mapping: '{"new-v4":"deepseek-v4-pro"}' } as any, 1)
    expect(f.channel.models).toBe('new-v4')
    expect(f.rows.map(m => m.displayName)).toEqual(['new-v4'])
    expect(f.manager.update).toHaveBeenCalledWith(GwModelGrantEntity, { modelId: oldId, status: 'active' }, { status: 'revoked' })
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 7 + c * 21)')
    expect(f.rows[0].price.input_yuan).toBe(2)
  })

  it('keeps the public identity, price and grants when only the upstream target changes', async () => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)
    const id = f.rows[0].id
    await f.models.updatePrice(id, { input_yuan: 7, output_yuan: 21 }, 1)
    await f.channels.update(4, { model_mapping: '{"v4-pro":"backup-v4"}' } as any, 1)
    expect(f.rows[0]).toEqual(expect.objectContaining({ id, displayName: 'v4-pro', upstreamMap: { 4: 'backup-v4' } }))
    expect(f.rows[0].price.input_yuan).toBe(7)
    expect(f.manager.update).not.toHaveBeenCalled()
  })

  it.each([false, true])('deletes the engine channel, retains pricing and revokes grants only for the last provider (shared=%s)', async (shared) => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)
    if (shared)
      await f.models.syncFromChannel(5, ['v4-pro'], mapping, 1)
    await f.channels.remove(4, 1)
    expect(f.client.delete).toHaveBeenCalledWith('/api/channel/4')
    expect(f.prices['v4-pro']).toBeDefined()
    if (shared) {
      expect(f.rows[0].channelIds).toEqual([5])
      expect(f.manager.update).not.toHaveBeenCalled()
    }
    else {
      expect(f.rows).toEqual([])
      expect(f.manager.update).toHaveBeenCalledWith(GwModelGrantEntity, expect.objectContaining({ status: 'active' }), { status: 'revoked' })
    }
  })

  it('gives two public aliases independent prices without requiring their shared upstream to have a price', async () => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: '{"v4-pro":"deepseek-v4-pro","v4-premium":"deepseek-v4-pro"}' } as any, 1)
    await f.models.updatePrice(f.rows.find(m => m.displayName === 'v4-premium').id, { input_yuan: 5, output_yuan: 15 }, 1)
    expect(Object.keys(f.prices).sort()).toEqual(['v4-premium', 'v4-pro'])
    expect(f.prices['v4-pro']['billing_setting.billing_expr']).toBe('tier("base", p * 2 + c * 10)')
    expect(f.prices['v4-premium']['billing_setting.billing_expr']).toBe('tier("base", p * 5 + c * 15)')
  })

  it('reconciles a channel deleted directly in new-api and revokes its last-provider grants', async () => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)
    const originalGet = f.client.get.getMockImplementation()
    f.client.get.mockImplementation(async (url: string, params?: any) => {
      if (url === '/api/channel/')
        return { items: [], total: 0 }
      if (url === '/api/channel/4')
        return null
      return originalGet(url, params)
    })
    expect(await f.channels.reconcileModels(0, 'system')).toEqual({ channels: 0, synced: 1, failed: 0 })
    expect(f.rows).toEqual([])
    expect(f.manager.update).toHaveBeenCalled()
    expect(f.prices['v4-pro']).toBeDefined()
  })

  it('never removes catalog bindings when the engine channel list is incomplete or unavailable', async () => {
    const f = fixture()
    await f.channels.update(4, { model_mapping: JSON.stringify(mapping) } as any, 1)
    f.client.get.mockResolvedValue({ items: [], total: 1 })
    expect((await f.channels.reconcileModels(0, 'system')).failed).toBe(1)
    expect(f.rows).toHaveLength(1)
    expect(f.manager.update).not.toHaveBeenCalled()
  })
})
