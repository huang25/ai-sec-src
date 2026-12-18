import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import * as XLSX from 'xlsx'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceImportService } from './import.service'
import { ReferenceQueryService } from './query.service'
import { ReferenceRowService } from './row.service'

function imports(empty = false) {
  let locked = false
  const columns: any[] = empty ? [] : [{ id: 'a', ord: 0, label: 'A', labelKey: 'A', active: true }, { id: 'b', ord: 2, label: 'B', labelKey: 'B', active: false }]
  const stored: any[] = []
  const rows: any = {
    find: async () => {
      if (!locked)
        throw new Error('read outside lock')
      return stored
    },
  }
  const manager: any = { insert: jest.fn(), update: jest.fn(), delete: jest.fn(), query: jest.fn(async (sql: string) => sql.includes('WITH removed') ? [{ count: 0 }] : [{ start: 4 }]) }
  const qb: any = { update: () => qb, set: () => qb, where: () => qb, andWhere: () => qb, execute: async () => ({ affected: 1 }) }
  manager.createQueryBuilder = () => qb
  const sources: any = {
    getOrFail: async () => ({ id: 's', currentVersionId: empty ? null : 'v' }),
    withWriteLock: async (_id, fn) => {
      locked = true
      try {
        return await fn()
      }
      finally {
        locked = false
      }
    },
    recountStats: async () => ({ rowCount: 2 }),
    writeLog: jest.fn(),
    writeRecoveryLog: jest.fn(),
  }
  const minio: any = { put: jest.fn(), remove: jest.fn() }
  const service = new ReferenceImportService({} as any, { find: async () => columns, create: x => x } as any, rows, { transaction: async fn => fn(manager) } as any, sources, {} as any, minio, {} as any)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['A', 'B'], ['new', 'inactive']]), 'S')
  const options = { buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), fileName: 't.xlsx', mimetype: '', dryRun: false, operatorId: 1 }
  return { service, options, manager, stored, minio }
}

it.each(['append', 'reimport'] as const)('%s 锁内读取并保留无效列', async (mode) => {
  const { service, options, manager } = imports()
  await service[mode]('s', options)
  expect(manager.insert.mock.calls.find(([e]) => e === ReferenceRowEntity)[1][0].cells).toEqual({ 0: 'new', 2: 'inactive' })
})
it('文件已含增量行时不会再复制一份', async () => {
  const { service, options, stored } = imports()
  stored.push({ id: 'r', ord: 0, cells: { 0: 'new', 2: 'inactive', 3: '历史软删值' }, origin: 'manual' })
  const result = await service.reimport('s', options)
  expect(result.rowCount).toBe(1)
  expect(result.summary.incrementalBring).toBe(0)
})
it('重导入保留只有无效列内容不同的增量行', async () => {
  const { service, options, stored, manager } = imports()
  stored.push({ id: 'r', ord: 0, cells: { 0: 'new', 2: 'old' }, origin: 'manual' })

  const result = await service.reimport('s', options)

  expect(result.summary).toMatchObject({ duplicated: 0, incrementalBring: 1 })
  expect(manager.insert.mock.calls.find(([entity]) => entity === ReferenceRowEntity)[1].map(row => row.cells)).toEqual([
    { 0: 'new', 2: 'inactive' },
    { 0: 'new', 2: 'old' },
  ])
})
it('没有列的旧基础数据表拒绝初始化导入', async () => {
  const { service, options } = imports(true)
  await expect(service.reimport('s', options)).rejects.toThrow('没有列结构')
})
it('追加重复在上传和写库前拒绝', async () => {
  const { service, options, stored, minio } = imports()
  stored.push({ id: 'r', cells: { 0: 'new', 2: 'inactive', 3: '历史软删值' } })
  await expect(service.append('s', options)).rejects.toThrow('重复')
  expect(minio.put).not.toHaveBeenCalled()
})

it('追加允许与当前行仅在无效列有差异', async () => {
  const { service, options, stored, manager } = imports()
  stored.push({ id: 'r', cells: { 0: 'new', 2: 'old' } })

  await service.append('s', options)

  expect(manager.insert).toHaveBeenCalledWith(ReferenceRowEntity, [
    expect.objectContaining({ cells: { 0: 'new', 2: 'inactive' } }),
  ])
})

it.each(['add', 'update', 'restore'] as const)('%s 按全部当前列比较，并忽略软删旧值', async (mode) => {
  const columns = [{ id: 'a', ord: 0, active: true }, { id: 'b', ord: 1, active: false }]
  const existing = { id: 'other', cells: { 0: '同名', 1: '已存在', 2: '软删旧值' } }
  const archived = { cells: { 0: '同名', 1: '仅无效列不同' }, manualColumns: [], origin: 'file' }
  const save = jest.fn()
  const manager = {
    query: jest.fn(async (sql: string) => sql.includes('FROM business_reference_data_row_history') ? [archived] : [{ start: 1 }]),
    find: jest.fn(async entity => entity === ReferenceRowEntity ? [existing] : columns),
    insert: jest.fn(),
    update: jest.fn(),
    getRepository: () => ({ save }),
  }
  const dataSource: any = { transaction: async action => action(manager) }
  const rows: any = {
    find: async () => [existing],
    findOne: async () => ({ id: 'r', cells: { 0: '同名', 1: '修改前' }, updatedAt: new Date() }),
  }
  const source: any = {
    getOrFail: jest.fn(),
    withWriteLock: async (_id, action) => action(),
    recountStats: async () => ({ rowCount: 2 }),
    writeLog: jest.fn(),
    writeRecoveryLog: jest.fn(),
  }
  const service = new ReferenceRowService(rows, { find: async () => columns } as any, dataSource, source)
  const write = async (inactiveValue: string) => {
    if (mode === 'add')
      return service.add('s', { a: '同名', b: inactiveValue }, 1)
    if (mode === 'update')
      return service.update('s', 'r', { changes: { b: inactiveValue } }, 1)
    archived.cells[1] = inactiveValue
    return service.restoreHistory('s', { historyId: 'archived' }, 1)
  }

  await expect(write('已存在')).rejects.toThrow(/完全一致|重复/)
  expect(save).not.toHaveBeenCalled()
  expect(manager.insert).not.toHaveBeenCalled()
  await expect(write('仅无效列不同')).resolves.toBeDefined()
})

it('锁内检查编辑时间戳和重复行，均拒绝覆盖', async () => {
  let locked = false
  const rows: any = {
    findOne: async () => {
      expect(locked).toBe(true)
      return { id: 'r', versionId: 'v', cells: { 0: 'old' }, updatedAt: new Date('2026-11-17') }
    },
    find: async () => [{ id: 'other', cells: { 0: 'taken' } }],
    save: jest.fn(),
  }
  const source: any = {
    getOrFail: async () => ({ currentVersionId: 'v' }),
    withWriteLock: async (_id, fn) => {
      locked = true
      try {
        return await fn()
      }
      finally {
        locked = false
      }
    },
  }
  const service = new ReferenceRowService(rows, { find: async () => [{ id: 'a', ord: 0, label: 'A', active: true }] } as any, {} as any, source)
  const longText = '甲'.repeat(2001)
  await expect(service.add('s', { a: longText }, 1)).rejects.toThrow('2000')
  await expect(service.update('s', 'r', { changes: { a: longText } }, 1)).rejects.toThrow('2000')
  await expect(service.update('s', 'r', { changes: { a: 'taken' } }, 1)).rejects.toThrow('重复')
  await expect(service.update('s', 'r', { changes: { a: 'new' }, expectedUpdatedAt: '2026-11-16' }, 1)).rejects.toThrow('其他人修改')
  expect(rows.save).not.toHaveBeenCalled()
})

function queries(size: number) {
  const sources: any = { findOne: async () => ({ id: 's', name: 'source' }) }
  const columns: any = { find: async () => [{ id: 'a', ord: 0, label: 'A' }] }
  const runner: any = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn(), isTransactionActive: true, rollbackTransaction: jest.fn(), release: jest.fn() }
  runner.manager = { getRepository: (entity: any) => entity.name === 'ReferenceTableEntity' ? sources : columns }
  let offset = 0
  const qb: any = {}
  for (const method of ['setQueryRunner', 'where', 'andWhere', 'orderBy', 'addOrderBy', 'limit']) qb[method] = () => qb
  qb.getMany = jest.fn(async () => {
    const n = Math.min(2000, size - offset)
    const result = Array.from({ length: n }, (_, i) => ({ id: String(offset + i), ord: offset + i, cells: { 0: '=1+1' } }))
    offset += n
    return result
  })
  const rows: any = { manager: { connection: { createQueryRunner: () => runner } }, createQueryBuilder: () => qb }
  const service = new ReferenceQueryService(sources, columns, rows)
  return { service, runner, qb }
}
it('超过5000行矩阵拒绝并释放连接', async () => {
  const { service, runner } = queries(5001)
  await expect(service.exportMatrix('s', 'active')).rejects.toThrow('CSV')
  expect(runner.release).toHaveBeenCalled()
})
it('截止后不再查下一批，连接释放且配置数据库超时', async () => {
  const { service, runner, qb } = queries(4000)
  jest.spyOn(Date, 'now').mockReturnValue(0)
  qb.getMany.mockImplementationOnce(async () => {
    jest.spyOn(Date, 'now').mockReturnValue(30001)
    return [{ id: 'r', ord: 0, cells: {} }]
  })
  try {
    await expect(service.exportMatrix('s', 'active')).rejects.toThrow('超时')
    expect(qb.getMany).toHaveBeenCalledTimes(1)
    expect(runner.release).toHaveBeenCalled()
    expect(runner.query).toHaveBeenCalledWith(expect.stringContaining('statement_timeout'), ['30000'])
  }
  finally { jest.restoreAllMocks() }
})
it('导出 CSV 转义公式且提前关闭流释放连接', async () => {
  const { service, runner } = queries(4000)
  const { stream } = await service.exportCsvStream('s', 'active')
  const reader = stream[Symbol.asyncIterator]()
  await reader.next()
  expect((await reader.next()).value).toContain('\'=1+1')
  await reader.return?.()
  await new Promise(setImmediate)
  expect(runner.release).toHaveBeenCalled()
})

it('导出 CSV 首批查询被取消时返回 408 并释放连接', async () => {
  const { service, runner, qb } = queries(4000)
  qb.getMany.mockRejectedValueOnce({ driverError: { code: '57014' } })
  await expect(service.exportCsvStream('s', 'active')).rejects.toMatchObject({ status: 408 })
  expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1)
  expect(runner.release).toHaveBeenCalledTimes(1)
})

it('导出 CSV 后续批次被取消时响应流抛错', async () => {
  const { service, runner, qb } = queries(4000)
  const { stream } = await service.exportCsvStream('s', 'active')
  qb.getMany.mockRejectedValueOnce({ driverError: { code: '57014' } })
  const collect = async () => {
    for await (const _chunk of stream) {
      // 下载方必须读完整个响应才能保存。
    }
  }
  await expect(collect()).rejects.toMatchObject({ status: 408 })
  expect(runner.release).toHaveBeenCalledTimes(1)
})

it('连续输入在首个回包后保留新值，后续请求使用新时间戳', async () => {
  const file = resolve(__dirname, '../../../../../web-2/src/views/system/business-reference-data/reference-table/useReferenceTableRows.js')
  const code = readFileSync(file, 'utf8').replace(/^import.*\r?\n/, '').replace('export function', 'function')
  const requests: any[] = []
  const api = { updateRow: jest.fn((_s, _r, input) => new Promise(resolve => requests.push({ input, resolve }))) }
  const scope: any = { businessReferenceDataApi: api, setTimeout: () => 1, clearTimeout: () => undefined }
  runInNewContext(`${code}\nthis.factory = createRowActions`, scope)
  const ds = { canUpdate: true, currentId: 's', rows: [{ id: 'r', cells: { a: 'old' }, updatedAt: 'T0' }], toast: jest.fn() }
  const actions = scope.factory(ds)
  actions.editCell('r', 'a', 'first')
  const saving = actions.flushRow('r')
  await new Promise(setImmediate)
  actions.editCell('r', 'a', 'second')
  requests[0].resolve({ id: 'r', cells: { a: 'first' }, updatedAt: 'T1' })
  await new Promise(setImmediate)
  expect(ds.rows[0].cells.a).toBe('second')
  expect(requests[1].input.expectedUpdatedAt).toBe('T1')
  requests[1].resolve({ id: 'r', cells: { a: 'second' }, updatedAt: 'T2' })
  await expect(saving).resolves.toBe(true)
  expect(ds.rows[0].cells.a).toBe('second')
})
