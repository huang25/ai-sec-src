import { DEFAULT_KEY_NAME, DEFAULT_KEY_TOKEN_NAME } from './key.constant'
import { GwKeyService } from './key.service'

describe('gwKeyService default key management', () => {
  function fixture(keyMaxPerUser = 1) {
    const rows: any[] = [{
      id: 1,
      userId: 7,
      newapiUserId: 70,
      newapiTokenId: 101,
      scene: 'user',
      name: DEFAULT_KEY_NAME,
      isDefault: true,
      fingerprint: 'old-fingerprint',
      status: 'active',
      unlimited: true,
      quotaLimit: null,
      modelScope: 'deleted-model',
      expiredAt: null,
      allowIps: '',
      createMeta: { requestModelIds: [99] },
    }]
    const tokens = new Map<number, any>([[101, {
      id: 101,
      name: DEFAULT_KEY_TOKEN_NAME,
      status: 1,
      used_quota: 100,
      unlimited_quota: true,
      model_limits_enabled: true,
      model_limits: 'deleted-model',
    }]])
    const grants = [{ modelId: 2, displayName: 'model-b', effective: true }]
    const events: any[] = []
    let nextToken = 101
    let failRemove = false
    const clone = (row: any) => row ? structuredClone(row) : null
    const patch = (id: number, data: any) => Object.assign(rows.find(r => r.id === id), data)
    const repo: any = {
      create: (row: any) => row,
      save: async (row: any) => {
        const saved = { ...row, id: rows.length + 1 }
        rows.push(saved)
        return clone(saved)
      },
      find: async ({ where }: any) => rows.filter(row => row.userId === where.userId).map(clone),
      findOneBy: async ({ id, userId, name }: any) => clone(rows.find(row => id !== undefined
        ? row.id === id
        : row.userId === userId && row.name === name && row.status !== 'revoked')),
      findOne: async ({ where }: any) => clone(rows.find(row => row.userId === where.userId && row.name === where.name && row.status !== 'revoked')),
      update: async (id: number, data: any) => patch(id, data),
      merge: (row: any, data: any) => Object.assign(row, data),
      manager: {
        transaction: async (work: any) => {
          const snapshot = structuredClone(rows)
          try {
            return await work({
              findOne: async (_entity: any, { where }: any) => clone(rows.find(row => row.id === where.id && row.userId === where.userId)),
              update: async (_entity: any, id: number, data: any) => {
                patch(id, data)
                const names = rows.filter(row => row.status !== 'revoked').map(row => `${row.userId}:${row.name}`)
                if (new Set(names).size !== names.length)
                  throw new Error('duplicate alive key name')
              },
            })
          }
          catch (error) {
            rows.splice(0, rows.length, ...snapshot)
            throw error
          }
        },
      },
    }
    const tokenApi = {
      create: jest.fn(async (_cred, input) => {
        const id = ++nextToken
        tokens.set(id, { id, status: 1, used_quota: 0, name: input.name, ...input })
        return { id }
      }),
      fetchKey: jest.fn(async (_cred, id) => `full-secret-${id}`),
      get: jest.fn(async (_cred, id) => clone(tokens.get(id))),
      update: jest.fn(async (_cred, input) => Object.assign(tokens.get(input.id), input)),
      setStatus: jest.fn(async (_cred, id, enabled) => { tokens.get(id).status = enabled ? 1 : 2 }),
      remove: jest.fn(async (_cred, id) => {
        if (id === 101 && failRemove)
          throw new Error('upstream unavailable')
        tokens.delete(id)
      }),
    }
    const service = new GwKeyService(tokenApi as any, { credentialOf: () => ({}) } as any, { findByUserId: async () => ({ initStatus: 'initialized', newapiUserId: 70 }) } as any, { effective: async () => ({ items: grants }) } as any, { get: () => ({ keyMaxPerUser }) } as any, { create: async () => {} } as any, { record: async (event: any) => events.push(structuredClone(event)) } as any, repo, {} as any, {} as any)
    return {
      service,
      rows,
      tokens,
      tokenApi,
      grants,
      events,
      failRemove: () => { failRemove = true },
    }
  }

  it('edits default expiry, IP and quota while repairing automatic model scope and preserving the token', async () => {
    const f = fixture()
    await f.service.update(7, 1, { name: DEFAULT_KEY_NAME, expires_at: null, allow_ips: '192.168.1.0/24', unlimited: false, quota_limit: 500 })
    expect(f.rows[0]).toMatchObject({ isDefault: true, name: DEFAULT_KEY_NAME, newapiTokenId: 101, quotaLimit: 500, allowIps: '192.168.1.0/24', modelScope: 'model-b', createMeta: { requestModelIds: null } })
    expect(f.tokens.get(101)).toMatchObject({ name: DEFAULT_KEY_TOKEN_NAME, remainQuota: 400, modelLimits: 'model-b' })
    expect(f.tokenApi.create).not.toHaveBeenCalled()
    expect(f.events.at(-1)).toMatchObject({ action: 'update', targetUserId: 7 })
  })

  it('allows restrictions to be saved with no model grants and safely disables the default key', async () => {
    const f = fixture()
    f.grants.splice(0)
    await f.service.update(7, 1, { allow_ips: '' })
    expect(f.tokens.get(101).status).toBe(2)
    expect(f.rows[0]).toMatchObject({ status: 'disabled', modelScope: '', createMeta: { convergedDisabled: true } })
  })

  it.each(['setStatus', 'adminSetStatus'] as const)('uses the engine status endpoint after syncing the whitelist through %s', async (method) => {
    const f = fixture()
    await f.service[method](7, 1, false)
    expect(f.tokens.get(101).status).toBe(2)

    await f.service[method](7, 1, true)

    expect(f.tokenApi.update).toHaveBeenCalledWith({}, { id: 101, modelLimitsEnabled: true, modelLimits: 'model-b' })
    expect(f.tokenApi.setStatus).toHaveBeenLastCalledWith({}, 101, true)
    expect(f.tokenApi.update.mock.invocationCallOrder[0]).toBeLessThan(f.tokenApi.setStatus.mock.invocationCallOrder[1])
    expect(f.tokens.get(101).status).toBe(1)
    expect(f.rows[0]).toMatchObject({ status: 'active', modelScope: 'model-b' })
    expect(f.events.at(-1)).toMatchObject({ action: 'enable' })
  })

  it('keeps the ledger disabled when the engine rejects enable after syncing the whitelist', async () => {
    const f = fixture()
    f.rows[0].status = 'disabled'
    f.tokens.get(101).status = 2
    f.tokenApi.setStatus.mockRejectedValueOnce(new Error('upstream unavailable'))

    await expect(f.service.adminSetStatus(7, 1, true)).rejects.toThrow('upstream unavailable')

    expect(f.rows[0].status).toBe('disabled')
    expect(f.tokens.get(101).status).toBe(2)
    expect(f.events).toHaveLength(0)
  })

  it('rejects ownership violations, reserved-name changes and manual default model narrowing', async () => {
    const f = fixture()
    await expect(f.service.update(8, 1, { allow_ips: '' })).rejects.toThrow()
    await expect(f.service.rotate(8, 1, { name: DEFAULT_KEY_NAME })).rejects.toThrow()
    await expect(f.service.update(7, 1, { name: 'renamed' })).rejects.toThrow('不能修改')
    await expect(f.service.update(7, 1, { model_ids: [2] })).rejects.toThrow('自动跟随')
    await expect(f.service.rotate(7, 1, { name: DEFAULT_KEY_NAME, model_ids: [2] })).rejects.toThrow('自动跟随')
    expect(f.tokenApi.update).not.toHaveBeenCalled()
    expect(f.tokenApi.create).not.toHaveBeenCalled()
  })

  it('rotates a default at the key count limit, preserving one default identity, workflow access and history', async () => {
    const f = fixture()
    const result = await f.service.rotate(7, 1, { name: DEFAULT_KEY_NAME, unlimited: true, allow_ips: '' })
    expect(result).toMatchObject({ id: 2, name: DEFAULT_KEY_NAME, key: 'full-secret-102', rotated_from: 1, models: ['model-b'] })
    expect(f.tokens.has(101)).toBe(false)
    expect(f.tokens.get(102).name).toBe(DEFAULT_KEY_TOKEN_NAME)
    expect(f.rows[0]).toMatchObject({ status: 'revoked', createMeta: { replacedBy: 2 } })
    expect(f.rows[1]).toMatchObject({ name: DEFAULT_KEY_NAME, isDefault: true, rotatedFrom: 1, createMeta: { requestModelIds: null, systemIssued: true } })
    expect(f.rows.filter(row => row.isDefault && row.status !== 'revoked')).toHaveLength(1)
    expect(await f.service.workflowKeyFor(7)).toEqual({ id: 2, key: 'full-secret-102' })
    expect(JSON.stringify([f.rows, f.events])).not.toContain(result.key)
    await expect(f.service.revoke(7, 2, 7)).rejects.toThrow('默认密钥')
    await expect(f.service.rotate(7, 1, { name: DEFAULT_KEY_NAME })).rejects.toThrow('撤销')
  })

  it('compensates failed old-token revocation and keeps the original default available', async () => {
    const f = fixture()
    f.failRemove()
    await expect(f.service.rotate(7, 1, { name: DEFAULT_KEY_NAME })).rejects.toThrow('upstream unavailable')
    expect(f.rows[0]).toMatchObject({ name: DEFAULT_KEY_NAME, isDefault: true, status: 'active', newapiTokenId: 101 })
    expect(f.rows[1].status).toBe('revoked')
    expect(f.tokens.has(101)).toBe(true)
    expect(f.tokens.has(102)).toBe(false)
    expect(f.events).toHaveLength(0)
  })

  it('keeps custom-key edit/rotation behavior and forbids rotation without effective authorization', async () => {
    const f = fixture()
    f.rows[0].isDefault = false
    f.rows[0].name = 'custom'
    await f.service.update(7, 1, { name: 'custom-edited', model_ids: [2] })
    const result = await f.service.rotate(7, 1, { name: 'custom-next', model_ids: [2] })
    expect(result.name).toBe('custom-next')
    expect(f.rows[1].isDefault).not.toBe(true)
    const unavailable = fixture()
    unavailable.grants.splice(0)
    await expect(unavailable.service.rotate(7, 1, { name: DEFAULT_KEY_NAME })).rejects.toThrow()
    expect(unavailable.tokenApi.create).not.toHaveBeenCalled()
  })

  it.each(['create', 'rename', 'rotate'])('reports a duplicate purpose name before sending %s to the gateway', async (operation) => {
    const f = fixture(3)
    f.rows[0].isDefault = false
    f.rows[0].name = 'existing-purpose'
    f.rows.push({ ...f.rows[0], id: 2, name: 'other-purpose', newapiTokenId: 102 })
    const dto = { name: ' existing-purpose ' }
    const request = operation === 'create'
      ? f.service.create(7, dto)
      : operation === 'rename'
        ? f.service.update(7, 2, dto)
        : f.service.rotate(7, 2, dto)

    await expect(request).rejects.toMatchObject({
      response: { code: '5009', message: '用途名称已存在，请换一个名称' },
    })
    expect(f.tokenApi.create).not.toHaveBeenCalled()
    expect(f.tokenApi.update).not.toHaveBeenCalled()
  })
})
