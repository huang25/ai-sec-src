import { ToolBusinessReferenceDataService } from './tool-business-reference-data.service'

function create(lookup: Record<string, jest.Mock>) {
  return new ToolBusinessReferenceDataService(lookup as any)
}

describe('toolBusinessReferenceDataService', () => {
  it('未知工具按参数错误返回', async () => {
    const service = create({})
    await expect(service.call('unknown_tool', {}))
      .resolves
      .toEqual({ status: 'error', kind: 'invalid-arguments', message: 'unknown tool: unknown_tool' })
  })

  it('schema 参数非法时不调用查询服务', async () => {
    const schema = jest.fn()
    const service = create({ schema })
    const result = await service.call('business_reference_data_schema', { limit: 0 })
    expect(result).toEqual({ status: 'error', kind: 'invalid-arguments', message: 'invalid arguments: limit must be an integer (1..50)' })
    expect(schema).not.toHaveBeenCalled()
  })

  it('查询成功时返回查询结果', async () => {
    const output = { sources: [], sourceCount: 0 }
    const service = create({ schema: jest.fn().mockResolvedValue(output) })
    await expect(service.call('business_reference_data_schema', { keyword: '品名' }))
      .resolves
      .toEqual({ status: 'ok', output })
  })

  it('查询业务失败归为 tool-error，保留原始消息', async () => {
    const service = create({ rows: jest.fn().mockRejectedValue(new Error('数据源「品名码」不存在或已删除')) })
    const result = await service.call('business_reference_data_rows', { source: '品名码' })
    expect(result).toEqual({ status: 'error', kind: 'tool-error', message: '数据源「品名码」不存在或已删除' })
  })
})
