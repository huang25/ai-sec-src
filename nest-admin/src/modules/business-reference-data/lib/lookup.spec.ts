import {
  clampRowLimit,
  findColumn,
  LookupColumnRef,
  mapWithConcurrency,
  normalizeLookupValue,
  resolveRowColumns,
  rowMatchesAll,
  ROWS_DEFAULT_LIMIT,
  ROWS_MAX_LIMIT,
  sqlMatchClause,
  sqlNormalizeExpression,
  sqlSortLengthExpression,
  toMatchMode,
} from './lookup'

const columns: LookupColumnRef[] = [
  { id: 'c-supplier', label: '供应商名称', labelKey: '供应商名称', aliases: ['供应商'] },
  { id: 'c-code', label: '供应商编码', labelKey: '供应商编码' },
  { id: 'c-drug', label: '药品名称', labelKey: '药品名称' },
]

describe('normalizeLookupValue', () => {
  it('text：全角转半角、去空白、大写', () => {
    expect(normalizeLookupValue(' 国药准字 Ｈ０００１ ')).toBe('国药准字H0001')
  })

  it('digits：只保留数字', () => {
    expect(normalizeLookupValue('编码：00123-45', 'digits')).toBe('0012345')
  })

  it('int：只留数字并去前导零，至少保留一位', () => {
    expect(normalizeLookupValue('02195     ', 'int')).toBe('2195')
    expect(normalizeLookupValue('206', 'int')).toBe('206')
    expect(normalizeLookupValue('000', 'int')).toBe('0')
    expect(normalizeLookupValue('', 'int')).toBe('')
  })

  it('spec：统一乘号并忽略大小写与空白', () => {
    expect(normalizeLookupValue('0.25g × 24片', 'spec')).toBe('0.25g*24片')
    expect(normalizeLookupValue('0.25G*24片', 'spec')).toBe('0.25g*24片')
  })
})

describe('sqlNormalizeExpression', () => {
  it('按模式的 SQL 表达式', () => {
    expect(sqlNormalizeExpression('r.cells ->> :c0')).toContain('upper(')
    expect(sqlNormalizeExpression('r.cells ->> :c0', 'digits')).toContain('[^0-9]')
    expect(sqlNormalizeExpression('r.cells ->> :c0', 'int')).toContain('ltrim(')
    expect(sqlNormalizeExpression('r.cells ->> :c0', 'spec')).toContain('translate(lower(')
  })
})

describe('findColumn', () => {
  it('columnId 精确命中', () => {
    expect(findColumn(columns, { columnId: 'c-code' })).toEqual({ status: 'resolved', column: columns[1] })
  })

  it('表头完全相等优先', () => {
    expect(findColumn(columns, { column: '供应商名称' })).toEqual({ status: 'resolved', column: columns[0] })
  })

  it('归一化表头命中（全角/空白/大小写差异）', () => {
    expect(findColumn(columns, { column: ' 供应商编码 ' })).toEqual({ status: 'resolved', column: columns[1] })
  })

  it('别名命中', () => {
    expect(findColumn(columns, { column: '供应商' })).toEqual({ status: 'resolved', column: columns[0] })
  })

  it('匹配到多列时返回 ambiguous', () => {
    const duplicated = [...columns, { id: 'c-drug2', label: '药品名称', labelKey: '药品名称' }]
    const found = findColumn(duplicated, { column: '药品名称' })
    expect(found.status).toBe('ambiguous')
    if (found.status === 'ambiguous')
      expect(found.columns.map(column => column.id)).toEqual(['c-drug', 'c-drug2'])
  })

  it('找不到列或未指定列时返回 not_found', () => {
    expect(findColumn(columns, { column: '规格' }).status).toBe('not_found')
    expect(findColumn(columns, {}).status).toBe('not_found')
  })
})

describe('toMatchMode', () => {
  it('只认 contains / contained_in，其余按 exact', () => {
    expect(toMatchMode('contains')).toBe('contains')
    expect(toMatchMode('contained_in')).toBe('contained_in')
    expect(toMatchMode('exact')).toBe('exact')
    expect(toMatchMode(undefined)).toBe('exact')
    expect(toMatchMode('CONTAINS')).toBe('exact')
  })
})

describe('sqlMatchClause', () => {
  it('exact 保持等值，contains / contained_in 用 strpos 避开 LIKE 通配符', () => {
    expect(sqlMatchClause('upper(x)', 'exact', ':v0')).toBe('upper(x) = :v0')
    expect(sqlMatchClause('upper(x)', 'contains', ':v0')).toBe('(upper(x) <> \'\' AND strpos(upper(x), :v0) > 0)')
    expect(sqlMatchClause('upper(x)', 'contained_in', ':v0')).toBe('(upper(x) <> \'\' AND strpos(:v0, upper(x)) > 0)')
  })

  it('长度降序表达式包住归一化表达式', () => {
    expect(sqlSortLengthExpression('r.cells ->> :c0', 'text')).toContain('length(upper(')
  })
})

describe('rowMatchesAll 包含匹配', () => {
  it('contains：列值包含匹配值', () => {
    const conditions = [{ cellKey: 'c-drug', mode: 'text' as const, value: '盐酸二甲双胍缓释片', match: 'contains' as const }]
    expect(rowMatchesAll({ 'c-drug': '盐酸二甲双胍缓释片(Ⅲ)' }, conditions)).toBe(true)
    expect(rowMatchesAll({ 'c-drug': '二甲双胍' }, conditions)).toBe(false)
  })

  it('contained_in：列值被匹配值包含', () => {
    const conditions = [{ cellKey: 'c-drug', mode: 'text' as const, value: '阿莫西林胶囊', match: 'contained_in' as const }]
    expect(rowMatchesAll({ 'c-drug': '阿莫西林' }, conditions)).toBe(true)
    expect(rowMatchesAll({ 'c-drug': '阿莫西林克拉维酸钾' }, conditions)).toBe(false)
  })

  it('空单元格不参与包含匹配', () => {
    const contains = [{ cellKey: 'c-drug', mode: 'text' as const, value: '阿莫西林', match: 'contains' as const }]
    const containedIn = [{ cellKey: 'c-drug', mode: 'text' as const, value: '阿莫西林胶囊', match: 'contained_in' as const }]
    expect(rowMatchesAll({ 'c-drug': '' }, contains)).toBe(false)
    expect(rowMatchesAll({ 'c-drug': '  ' }, containedIn)).toBe(false)
    expect(rowMatchesAll({}, containedIn)).toBe(false)
  })

  it('不传 match 时仍按等值比较', () => {
    const conditions = [{ cellKey: 'c-drug', mode: 'text' as const, value: '阿莫西林' }]
    expect(rowMatchesAll({ 'c-drug': '阿莫西林' }, conditions)).toBe(true)
    expect(rowMatchesAll({ 'c-drug': '阿莫西林胶囊' }, conditions)).toBe(false)
  })
})

describe('rowMatchesAll', () => {
  const conditions = [
    { cellKey: 'c-supplier', mode: 'text' as const, value: '国药控股' },
    { cellKey: 'c-drug', mode: 'text' as const, value: '阿莫西林' },
  ]

  it('所有条件都命中才为 true（AND）', () => {
    expect(rowMatchesAll({ 'c-supplier': ' 国药 控股 ', 'c-drug': '阿莫西林' }, conditions)).toBe(true)
    expect(rowMatchesAll({ 'c-supplier': '国药控股', 'c-drug': '头孢' }, conditions)).toBe(false)
    expect(rowMatchesAll({ 'c-supplier': '上药控股', 'c-drug': '阿莫西林' }, conditions)).toBe(false)
  })

  it('按条件的归一化模式比较', () => {
    const numeric = [{ cellKey: 'c-code', mode: 'digits' as const, value: '0012345' }]
    expect(rowMatchesAll({ 'c-code': '编码：00123-45' }, numeric)).toBe(true)
    const crossTable = [{ cellKey: 'c-code', mode: 'int' as const, value: '206' }]
    expect(rowMatchesAll({ 'c-code': '0206' }, crossTable)).toBe(true)
    expect(rowMatchesAll({ 'c-code': '207' }, crossTable)).toBe(false)
  })

  it('没有条件时不算命中', () => {
    expect(rowMatchesAll({ 'c-supplier': '国药控股' }, [])).toBe(false)
  })
})

describe('mapWithConcurrency', () => {
  it('保持顺序且并发不超过上限', async () => {
    let running = 0
    let peak = 0
    const result = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
      running++
      peak = Math.max(peak, running)
      await new Promise(resolve => setTimeout(resolve, 1))
      running--
      return item * 10
    })
    expect(result).toEqual([10, 20, 30, 40, 50])
    expect(peak).toBeLessThanOrEqual(2)
  })
})

describe('clampRowLimit', () => {
  it('缺省或非法走默认值，超上限截断', () => {
    expect(clampRowLimit(undefined)).toBe(ROWS_DEFAULT_LIMIT)
    expect(clampRowLimit('abc')).toBe(ROWS_DEFAULT_LIMIT)
    expect(clampRowLimit(0)).toBe(ROWS_DEFAULT_LIMIT)
    expect(clampRowLimit(200)).toBe(200)
    expect(clampRowLimit(ROWS_MAX_LIMIT + 1)).toBe(ROWS_MAX_LIMIT)
  })
})

describe('resolveRowColumns', () => {
  it('不传时返回全部可用列', () => {
    const result = resolveRowColumns(columns)
    expect(result.status).toBe('resolved')
    expect(result.status === 'resolved' && result.columns.map(column => column.id)).toEqual(['c-supplier', 'c-code', 'c-drug'])
  })

  it('按表头或别名定位，保序去重', () => {
    const result = resolveRowColumns(columns, ['供应商编码', '供应商', '供应商名称'])
    expect(result.status).toBe('resolved')
    expect(result.status === 'resolved' && result.columns.map(column => column.id)).toEqual(['c-code', 'c-supplier'])
  })

  it('列不存在或多列歧义时整体报错', () => {
    const result = resolveRowColumns(columns, ['不存在的列'])
    expect(result.status).toBe('error')
    expect(result.status === 'error' && result.message).toContain('不存在')

    const duplicated: LookupColumnRef[] = [
      { id: 'c-1', label: '编码', labelKey: '编码' },
      { id: 'c-2', label: '编码', labelKey: '编码' },
    ]
    const ambiguous = resolveRowColumns(duplicated, ['编码'])
    expect(ambiguous.status).toBe('error')
    expect(ambiguous.status === 'error' && ambiguous.message).toContain('多列')
  })
})
