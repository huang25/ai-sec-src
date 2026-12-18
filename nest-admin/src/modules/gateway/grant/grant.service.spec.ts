import { GrantService } from './grant.service'

jest.mock('../key/gw-converge.service', () => ({ GwConvergeService: class {} }))
jest.mock('../audit/gateway-audit.service', () => ({ GatewayAuditService: class {} }))

describe('grantService model options', () => {
  it('returns the full option list without exposing channel mappings or prices', async () => {
    const repository = { find: jest.fn().mockResolvedValue(Array.from({ length: 120 }, (_, i) => ({
      id: i + 1,
      displayName: `model-${i}`,
      status: i ? 'enabled' : 'draft',
      channelIds: [1],
      upstreamMap: { 1: 'private-model' },
      price: { input_yuan: 12 },
    }))) }
    const service = new GrantService({} as any, repository as any, {} as any, {} as any, {} as any, {} as any)
    const result = await service.modelOptions()
    expect(result.items).toHaveLength(120)
    expect(result.items[0]).toEqual({ id: 1, displayName: 'model-0', status: 'draft' })
    expect(repository.find).toHaveBeenCalledWith({
      select: { id: true, displayName: true, status: true },
      order: { displayName: 'ASC', id: 'ASC' },
    })
  })
})
