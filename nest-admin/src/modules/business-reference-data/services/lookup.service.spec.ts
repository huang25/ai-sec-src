import { BadRequestException } from '@nestjs/common'

import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceLookupService } from './lookup.service'

function column(partial: Partial<ReferenceColumnEntity>): ReferenceColumnEntity {
  return {
    id: 'c-1',
    sourceId: 'src-1',
    label: '列',
    labelKey: '列',
    aliases: [],
    ord: 0,
    active: true,
    present: true,
    createBy: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    deleted: false,
    ...partial,
  }
}

const source = {
  id: 'src-1',
  name: '品名码',
  currentVersionId: 'ver-1',
  deleted: false,
  rowCount: 3,
  columnCount: 2,
}

interface QueryMock {
  qb: any
  calls: { skip?: number, take?: number, where: string[], params: Record<string, unknown>, order: string[] }
}

function createQueryMock(rows: Array<Record<string, any>>): QueryMock {
  const calls: QueryMock['calls'] = { where: [], params: {}, order: [] }
  const qb: any = {}
  const recordWhere = (sql: string) => {
    calls.where.push(sql)
    return qb
  }
  qb.where = jest.fn(recordWhere)
  qb.andWhere = jest.fn(recordWhere)
  qb.setParameter = jest.fn((key: string, value: unknown) => {
    calls.params[key] = value
    return qb
  })
  qb.orderBy = jest.fn((sort: string, order: string) => {
    calls.order.push(`${sort} ${order}`)
    return qb
  })
  qb.addOrderBy = jest.fn((sort: string, order: string) => {
    calls.order.push(`${sort} ${order}`)
    return qb
  })
  qb.skip = jest.fn((value: number) => {
    calls.skip = value
    return qb
  })
  qb.take = jest.fn((value: number) => {
    calls.take = value
    return qb
  })
  qb.getMany = jest.fn(async () => rows)
  return { qb, calls }
}

function createService(options: {
  source?: Record<string, any> | null
  columns?: ReferenceColumnEntity[]
  rows?: Array<Record<string, any>>
}) {
  const sources = {
    findOne: jest.fn(async () => (options.source === undefined ? source : options.source)),
    find: jest.fn(async () => (options.source ? [options.source] : [source])),
  }
  const columns = { find: jest.fn(async () => options.columns ?? []) }
  const query = createQueryMock(options.rows ?? [])
  const rows = { createQueryBuilder: jest.fn(() => query.qb) }
  const service = new ReferenceLookupService(sources as any, columns as any, rows as any)
  return { service, query, sources }
}

describe('referenceLookupService.rows', () => {
  const dictColumns = [
    column({ id: 'c-name', label: '类别名称', ord: 0 }),
    column({ id: 'c-code', label: '类别编码', ord: 1 }),
    column({ id: 'c-off', label: '停用列', ord: 2, active: false }),
  ]

  it('返回全部有效列，按表头映射单元格，缺失值为空串', async () => {
    const { service } = createService({
      columns: dictColumns,
      rows: [
        { id: 'r1', ord: 0, cells: { 0: '阿莫西林', 1: '0301' } },
        { id: 'r2', ord: 1, cells: { 0: '头孢' } },
      ],
    })

    const result = await service.rows({ source: '品名码' })

    expect(result.columns.map(item => item.label)).toEqual(['类别名称', '类别编码'])
    expect(result.rows).toEqual([
      { rowId: 'r1', values: { 类别名称: '阿莫西林', 类别编码: '0301' } },
      { rowId: 'r2', values: { 类别名称: '头孢', 类别编码: '' } },
    ])
    expect(result.count).toBe(2)
    expect(result.truncated).toBe(false)
  })

  it('多取一行判定还有下一页，并透传 offset', async () => {
    const { service, query } = createService({
      columns: dictColumns,
      rows: [
        { id: 'r1', ord: 0, cells: {} },
        { id: 'r2', ord: 1, cells: {} },
        { id: 'r3', ord: 2, cells: {} },
      ],
    })

    const result = await service.rows({ sourceId: 'src-1', limit: 2, offset: 5 })

    expect(query.calls.take).toBe(3)
    expect(query.calls.skip).toBe(5)
    expect(result.count).toBe(2)
    expect(result.truncated).toBe(true)
    expect(result.rows.map(row => row.rowId)).toEqual(['r1', 'r2'])
  })

  it('columns 只投影指定表头', async () => {
    const { service } = createService({
      columns: dictColumns,
      rows: [{ id: 'r1', ord: 0, cells: { 0: '阿莫西林', 1: '0301' } }],
    })

    const result = await service.rows({ sourceId: 'src-1', columns: ['类别编码'] })

    expect(result.columns).toEqual([{ id: 'c-code', label: '类别编码' }])
    expect(result.rows[0].values).toEqual({ 类别编码: '0301' })
  })

  it('filters 走与 lookup 相同的列定位，列不存在时报错', async () => {
    const { service } = createService({ columns: dictColumns })

    await expect(service.rows({
      sourceId: 'src-1',
      filters: [{ column: '不存在的列', value: 'x' }],
    })).rejects.toThrow(BadRequestException)

    const ok = createService({ columns: dictColumns, rows: [] })
    await ok.service.rows({
      sourceId: 'src-1',
      filters: [{ column: '类别编码', value: '0301' }],
    })
    expect(Object.values(ok.query.calls.params)).toEqual(expect.arrayContaining(['1', '0301']))
  })

  it('数据源不存在时报错', async () => {
    const missing = createService({ source: null })
    await expect(missing.service.rows({ source: '不存在' })).rejects.toThrow(BadRequestException)
  })

  it('没有可用列时报错', async () => {
    const { service } = createService({
      columns: [column({ id: 'c-off', label: '停用列', active: false })],
    })
    await expect(service.rows({ sourceId: 'src-1' })).rejects.toThrow('没有可用列')
  })
})

describe('referenceLookupService.lookup 包含匹配', () => {
  const dictColumns = [
    column({ id: 'c-name', label: '类别名称', ord: 0 }),
    column({ id: 'c-code', label: '类别编码', ord: 1 }),
  ]

  it('contained_in：按长度降序粗筛、回显 match、空单元格不参与', async () => {
    const { service, query } = createService({
      columns: dictColumns,
      rows: [
        { id: 'r1', ord: 0, cells: { 0: '阿莫西林', 1: '0301' } },
        { id: 'r2', ord: 1, cells: { 0: '', 1: '0000' } },
      ],
    })

    const result = await service.lookup([{
      source: '品名码',
      matches: [{ column: '类别名称', value: '阿莫西林胶囊', match: 'contained_in' }],
    }])

    const item = result.items[0]
    expect(item.status).toBe('matched')
    expect(item.matches[0].match).toBe('contained_in')
    expect(item.candidates).toEqual([{ rowId: 'r1', values: { 类别名称: '阿莫西林', 类别编码: '0301' } }])
    expect(query.calls.where.some(sql => sql.includes('strpos(:v0, '))).toBe(true)
    expect(query.calls.order[0]).toContain('length(')
    expect(query.calls.order[0]).toContain('DESC')
  })

  it('contains：命中多行时 ambiguous，候选截断到 5 条', async () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: `r${index}`,
      ord: index,
      cells: { 0: `盐酸二甲双胍缓释片(${index})`, 1: `0${index}` },
    }))
    const { service, query } = createService({ columns: dictColumns, rows })

    const result = await service.lookup([{
      source: '品名码',
      matches: [{ column: '类别名称', value: '盐酸二甲双胍缓释片', match: 'contains' }],
    }])

    const item = result.items[0]
    expect(item.status).toBe('ambiguous')
    expect(item.candidates).toHaveLength(5)
    expect(item.truncated).toBe(true)
    expect(query.calls.where.some(sql => sql.includes('strpos(upper('))).toBe(true)
  })

  it('不传 match 时按等值、不按长度排序', async () => {
    const { service, query } = createService({
      columns: dictColumns,
      rows: [{ id: 'r1', ord: 0, cells: { 0: '阿莫西林', 1: '0301' } }],
    })

    const result = await service.lookup([{
      source: '品名码',
      matches: [{ column: '类别名称', value: ' 阿莫西林 ' }],
    }])

    expect(result.items[0].status).toBe('matched')
    expect(result.items[0].matches[0].match).toBe('exact')
    expect(query.calls.order.join(' ')).not.toContain('length(')
    expect(query.calls.where.some(sql => sql.includes('= :v0'))).toBe(true)
  })

  it('未知 match 值按 exact 处理', async () => {
    const { service } = createService({
      columns: dictColumns,
      rows: [{ id: 'r1', ord: 0, cells: { 0: '阿莫西林', 1: '0301' } }],
    })

    const result = await service.lookup([{
      source: '品名码',
      matches: [{ column: '类别名称', value: '阿莫西林', match: 'CONTAINS' as any }],
    }])

    expect(result.items[0].matches[0].match).toBe('exact')
    expect(result.items[0].status).toBe('matched')
  })
})
