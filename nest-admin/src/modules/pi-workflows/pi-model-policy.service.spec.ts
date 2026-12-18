import { PiModelPolicyService } from './pi-model-policy.service'

jest.mock('~/modules/gateway/grant/grant.service', () => ({ GrantService: class {} }))
jest.mock('~/modules/gateway/quota/quota.service', () => ({ GwQuotaService: class {} }))
jest.mock('~/modules/gateway/lib/newapi-client.service', () => ({ NewapiClientService: class {} }))

describe('工作流模型授权提示', () => {
  function fixture() {
    const grants = { effective: jest.fn(async () => ({ items: [] as any[] })) }
    const quota = { getUserQuota: jest.fn(async () => ({ status: 1, quota: 100 })) }
    const models = { findOne: jest.fn(async () => ({ channelIds: [6, 8] })) }
    const client = { get: jest.fn(async () => ({ total: 3, items: [
      { id: 6, name: '企业模型渠道', status: 1, key: 'must-not-display' },
      { id: 8, name: '备用渠道', status: 3 },
      { id: 9, name: '无关渠道', status: 1 },
    ] })) }
    const service = new PiModelPolicyService(grants as any, quota as any, models as any, client as any)
    return { service, grants, quota, models, client }
  }

  it('未授权时说明工作流模型、关联渠道和授权入口，不泄露内部编号或认证信息', async () => {
    const f = fixture()
    const error = await f.service.authorize('newapi/Qwen3.8-27B-FP8', 10).catch(error => error)
    expect(error.getStatus()).toBe(403)
    expect(error.message).toContain('当前工作流使用模型「Qwen3.8-27B-FP8」')
    expect(error.message).toContain('企业模型渠道')
    expect(error.message).toContain('备用渠道（自动停用）')
    expect(error.message).toContain('员工模型与额度')
    expect(error.message).not.toMatch(/渠道6|渠道8|无关渠道|must-not-display|newapi\//)
    expect(f.quota.getUserQuota).not.toHaveBeenCalled()
  })

  it('渠道查询失败仍给出模型名称和明确的授权提示', async () => {
    const f = fixture()
    f.client.get.mockRejectedValue(new Error('engine offline'))
    await expect(f.service.authorize('newapi/Qwen3.8-27B-FP8', 10)).rejects.toThrow(
      '当前工作流使用模型「Qwen3.8-27B-FP8」（关联渠道暂无法获取）',
    )
  })

  it('已授权但未生效时显示具体原因', async () => {
    const f = fixture()
    f.grants.effective.mockResolvedValue({ items: [{ displayName: 'Qwen3.8-27B-FP8', effective: false, reason: '模型未启用' }] })
    await expect(f.service.authorize('newapi/Qwen3.8-27B-FP8', 10)).rejects.toThrow('模型未启用')
  })

  it('正常授权路径不额外查询渠道或模型目录', async () => {
    const f = fixture()
    f.grants.effective.mockResolvedValue({ items: [{ displayName: 'Qwen3.8-27B-FP8', effective: true }] })
    await expect(f.service.authorize('newapi/Qwen3.8-27B-FP8', 10)).resolves.toMatchObject({ model: 'Qwen3.8-27B-FP8' })
    expect(f.client.get).not.toHaveBeenCalled()
    expect(f.models.findOne).not.toHaveBeenCalled()
  })
})
