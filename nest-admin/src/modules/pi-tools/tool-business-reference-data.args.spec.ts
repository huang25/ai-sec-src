import { parseLookupArgs, parseMatchConditions, parseRowsArgs, parseSchemaArgs } from './tool-business-reference-data.args'

describe('toolBusinessReferenceData args', () => {
  describe('parseMatchConditions', () => {
    it('保留 match 匹配方式，避免包含匹配被静默降级为等值匹配', () => {
      const parsed = parseMatchConditions([{ column: '类别名称', value: '阿莫西林胶囊', match: 'contained_in' }], 5)
      expect(parsed.error).toBeUndefined()
      expect(parsed.matches).toEqual([
        { column: '类别名称', columnId: undefined, value: '阿莫西林胶囊', normalize: undefined, match: 'contained_in' },
      ])
    })

    it('未传 match 时保持 undefined，由服务端按 exact 处理', () => {
      const parsed = parseMatchConditions([{ columnId: 'c1', value: '国药准字H0001' }], 5)
      expect(parsed.matches?.[0]).toMatchObject({ columnId: 'c1', match: undefined })
    })

    it('拒绝未知匹配方式', () => {
      expect(parseMatchConditions([{ column: '药品名称', value: '阿莫西林', match: 'fuzzy' }], 5).error)
        .toBe('match must be exact|contains|contained_in')
    })

    it('normalize 与 match 可同时出现', () => {
      const parsed = parseMatchConditions([{ column: '药品编码', value: '0206', normalize: 'int', match: 'contains' }], 5)
      expect(parsed.matches?.[0]).toMatchObject({ normalize: 'int', match: 'contains' })
    })
  })

  it('schema 参数全可选，保留 tags 与 limit', () => {
    const parsed = parseSchemaArgs({ keyword: '品名', tags: ['药品', '中药'], limit: 5 })
    expect(parsed).toEqual({ status: 'ok', value: { sourceId: undefined, keyword: '品名', columnLabel: undefined, tags: ['药品', '中药'], limit: 5 } })
  })

  it('schema 拒绝超长字符串参数', () => {
    expect(parseSchemaArgs({ sourceId: 'x'.repeat(65) }))
      .toEqual({ status: 'error', message: 'invalid arguments: string parameter is too long or not a string' })
  })

  it('lookup 拒绝空 requests', () => {
    expect(parseLookupArgs({ requests: [] }))
      .toEqual({ status: 'error', message: 'invalid arguments: requests must be an array (1..20)' })
  })

  it('lookup 把 matches 非法原因拼进参数错误', () => {
    expect(parseLookupArgs({ requests: [{ source: '品名码', matches: [] }] }))
      .toEqual({ status: 'error', message: 'invalid arguments: matches must be an array (1..5)' })
  })

  it('rows 至少要求 source 或 sourceId', () => {
    expect(parseRowsArgs({}))
      .toEqual({ status: 'error', message: 'invalid arguments: source or sourceId is required' })
  })

  it('rows 拒绝非法分页参数', () => {
    expect(parseRowsArgs({ source: '品名码', offset: -1 }))
      .toEqual({ status: 'error', message: 'invalid arguments: offset must be a non-negative integer' })
  })
})
