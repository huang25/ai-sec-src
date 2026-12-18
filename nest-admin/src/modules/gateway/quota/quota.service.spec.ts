import { formatQuotaYuan, quotaJournalContent } from './quota-display'
import { GwQuotaService } from './quota.service'

jest.mock('../lib/newapi-client.service', () => ({ NewapiClientService: class {} }))
jest.mock('../audit/gateway-audit.service', () => ({ GatewayAuditService: class {} }))
jest.mock('~/modules/system/log/services/operation-log.service', () => ({ OperationLogService: class {} }))

describe('额度流水中文展示', () => {
  it.each([
    ['Increased user quota by 500000', '增加额度 1 元'],
    ['Decreased user quota by 250000', '减少额度 0.5 元'],
    ['Overrode user quota from 500000 to 0', '余额由 1 元 调整为 0 元'],
    ['Overrode user quota from 0 to -1', '余额由 0 元 调整为 -0.000002 元'],
  ])('兼容历史英文流水 %s', (content, expected) => {
    expect(quotaJournalContent({ content })).toBe(expected)
  })

  it('优先使用稳定的 op 标识，将额度与实际 tokens 区分', () => {
    expect(quotaJournalContent({
      content: 'upstream fallback',
      other: JSON.stringify({ op: { action: 'user.quota_add', params: { quota: 500000 } } }),
    })).toBe('增加额度 1 元')
    expect(formatQuotaYuan(null)).toBe('未记录')
    expect(formatQuotaYuan(0)).toBe('0 元')
    expect(quotaJournalContent({ content: 'Unknown upstream record', other: '{' })).toBe('上游额度记录（暂无中文描述）')
  })

  it('个人和全部流水均按上游 ID 关联当前平台名称，保留原始内容及分页', async () => {
    const item = { id: 8, user_id: 77, username: 'plat-10', content: 'Increased user quota by 500000' }
    const client = { get: jest.fn().mockResolvedValue({ items: [item, { ...item, id: 9, user_id: 999 }], total: 12, page: 2, page_size: 10 }) }
    const userRepo = { findBy: jest.fn().mockResolvedValue([{ id: 10, username: 'testuser02', nickname: '新昵称' }]) }
    const accounts = {
      findOneBy: jest.fn().mockResolvedValue({ userId: 10, newapiUserId: 77, initStatus: 'initialized', newapiUsername: 'plat-10' }),
      findBy: jest.fn().mockResolvedValue([{ userId: 10, newapiUserId: 77, displayName: '旧昵称' }]),
      manager: { getRepository: jest.fn().mockReturnValue(userRepo) },
    }
    const service = new GwQuotaService(client as any, accounts as any, {} as any, {} as any)
    for (const result of [await service.journal(10, { page: 2 }), await service.journalAll({ page: 2 })]) {
      expect(result).toMatchObject({ total: 12, page: 2, page_size: 10 })
      expect(result.items[0]).toMatchObject({ ...item, platform_user_id: 10, platform_username: '新昵称', display_content: '增加额度 1 元' })
      expect(result.items[1]).toMatchObject({ platform_user_id: null, platform_username: null })
    }
    expect(client.get).toHaveBeenCalledWith('/api/log/', expect.objectContaining({ username: 'plat-10' }))
  })
})
