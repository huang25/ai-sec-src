import * as XLSX from 'xlsx'
import { BusinessReferenceDataController } from '../business-reference-data.controller'
import { ReferenceColumnEntity } from '../entities/reference-column.entity'
import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceImportService } from './import.service'

function file(matrix: string[][], multi = false) {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(matrix), '主表')
  if (multi)
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['其他']]), '其他')
  return { buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), fileName: 'a.xlsx', mimetype: '', operatorId: 1 }
}
it('超长内容预览给出完整错误行号，绕过前端直接提交仍拒绝且不写库', async () => {
  const minio: any = { put: jest.fn() }
  const service = new ReferenceImportService({ existsBy: async () => false } as any, {} as any, {} as any, {} as any, {} as any, {} as any, minio, {} as any)
  const options = file([['备注'], ['正常'], [], ['x'.repeat(2001)]])
  const preview: any = await service.importNew({}, { ...options, dryRun: true })
  expect(preview.valid).toBe(false)
  expect(preview.errors[0]).toMatchObject({ row: 4, column: '备注' })
  await expect(service.importNew({}, { ...options, dryRun: false })).rejects.toThrow('第 4 行')
  expect(minio.put).not.toHaveBeenCalled()
})
it('多工作表提交必须指定选择；表头文件预览允许零行', async () => {
  const service = new ReferenceImportService({ existsBy: async () => false } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
  await expect(service.importNew({}, { ...file([['A']], true), dryRun: false })).rejects.toThrow('选择')
  const preview: any = await service.importNew({}, { ...file([['A']]), dryRun: true })
  expect(preview.valid).toBe(true)
  expect(preview.rowCount).toBe(0)
  expect(preview.columnCount).toBe(1)
})

it.each(['append', 'reimport'] as const)('%s 文件内部按整行判断重复', async (mode) => {
  const columns: any = { find: async () => [
    { ord: 0, label: '名称', labelKey: '名称', active: true },
    { ord: 2, label: '备注', labelKey: '备注', active: false },
  ] }
  const rows: any = { find: async () => [] }
  const sources: any = { getOrFail: async () => ({ id: 's' }) }
  const service = new ReferenceImportService({} as any, columns, rows, {} as any, sources, {} as any, {} as any, {} as any)
  const distinct = file([['名称', '备注'], ['同名', '备注 A'], ['同名', '备注 B']])
  const duplicate = file([['名称', '备注'], ['同名', '备注 A'], ['同名', '备注 A']])

  expect(await service[mode]('s', { ...distinct, dryRun: true })).toMatchObject({ valid: true })
  expect(await service[mode]('s', { ...duplicate, dryRun: true })).toMatchObject({
    valid: false,
    errors: [{ row: 3, reason: expect.stringContaining('文件内重复') }],
  })
})
it('两个导出入口固定各自范围，CSV同样固定范围', async () => {
  const query: any = {
    exportMatrix: jest.fn(async () => ({ matrix: [] })),
    exportCsvStream: jest.fn(async () => ({
      fileName: 'x.csv',
      stream: (async function* () {
        yield 'a'
      })(),
    })),
  }
  const controller = new BusinessReferenceDataController({} as any, {} as any, {} as any, {} as any, query, {} as any)
  const reply: any = { header: jest.fn().mockReturnThis(), send: jest.fn() }
  await controller.exportBusiness('s', '', reply)
  await controller.exportMaintenance('s', '', reply)
  expect(query.exportMatrix.mock.calls).toEqual([['s', 'active'], ['s', 'all']])
  await controller.exportBusiness('s', 'csv', reply)
  await controller.exportMaintenance('s', 'csv', reply)
  expect(query.exportCsvStream.mock.calls).toEqual([['s', 'active'], ['s', 'all']])
})

it('重导入保留增量行的已删列值，预览仅统计当前列的人工修改', async () => {
  const oldVersion = { id: 'v1', versionNo: 1 }
  const source = { id: 'source', currentVersionId: oldVersion.id }
  const columns: any = { find: async () => [
    { id: 'name', ord: 0, label: '名称', labelKey: '名称', active: true },
    { id: 'note', ord: 2, label: '备注', labelKey: '备注', active: false },
  ] }
  const incremental = {
    id: 'row-2',
    ord: 1,
    origin: 'manual',
    cells: { 0: '补录', 2: '仍可维护', 1: '已删列值' },
    manualColumns: ['0', '2', '1'],
  }
  const rows: any = { find: async () => [
    { id: 'row-1', ord: 0, origin: 'file', cells: { 0: '旧行', 1: '旧值' }, manualColumns: ['1'] },
    incremental,
  ] }
  const qb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute: jest.fn(async () => ({ affected: 1 })),
  }
  const manager = { update: jest.fn(), insert: jest.fn(), query: jest.fn(async (sql: string) => sql.includes('WITH removed') ? [{ count: 2 }] : [{ start: 8 }]), createQueryBuilder: () => qb }
  const dataSource: any = { transaction: async action => action(manager) }
  const sourceService: any = {
    getOrFail: async () => source,
    withWriteLock: async (_sourceId, action) => action(),
    recountStats: jest.fn(),
    writeLog: jest.fn(),
  }
  const minio: any = { put: jest.fn() }
  const service = new ReferenceImportService({} as any, columns, rows, dataSource, sourceService, {} as any, minio, {} as any)

  const options = { ...file([['备注', '名称'], ['新备注', '新行']]), includeIncremental: true }
  const preview = await service.reimport(source.id, { ...options, dryRun: true })
  expect(preview.summary).toMatchObject({ incrementalBring: 1, manualOverwritten: 1 })
  const result = await service.reimport(source.id, { ...options, dryRun: false })
  expect(result.summary).toMatchObject({ incrementalBring: 1, manualOverwritten: 1 })
  const [, insertedRows] = manager.insert.mock.calls.find(([entity]) => entity === ReferenceRowEntity)
  expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO business_reference_data_row_history'), [source.id, 1, 'reimport', expect.any(String), null])
  expect(result.historyBatchId).toBeTruthy()
  expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('next_row_ord'), [source.id, 2])
  expect(insertedRows[0]).toMatchObject({ ord: 8, cells: { 0: '新行', 2: '新备注' } })
  expect(insertedRows[1]).toMatchObject({ sourceId: source.id, origin: 'manual', ord: 9 })
  expect(insertedRows[1].cells).toEqual(incremental.cells)
  expect(insertedRows[1].manualColumns).toEqual(incremental.manualColumns)
})

it('重导入/追加列结构不一致只报一条错误，不再产出空行重复，并回传列名供直接新建表', async () => {
  const columns: any = { find: async () => [
    { id: 'c-1', ord: 0, label: '药品编码', labelKey: '药品编码', active: true },
    { id: 'c-2', ord: 1, label: '药品名称', labelKey: '药品名称', active: true },
  ] }
  const rows: any = { find: async () => [
    { id: 'row-1', ord: 0, origin: 'file', cells: { 0: 'YP-0001', 1: '阿莫西林' }, manualColumns: [] },
  ] }
  const sourceService: any = {
    getOrFail: async () => ({ id: 'source' }),
    withWriteLock: async (_sourceId: string, action: () => Promise<unknown>) => action(),
    recountStats: jest.fn(),
    writeLog: jest.fn(),
  }
  const minio: any = { put: jest.fn() }
  const service = new ReferenceImportService({} as any, columns, rows, {} as any, sourceService, {} as any, minio, {} as any)

  const options = { ...file([['编码'], ['A'], ['B'], ['C']]), dryRun: true }
  const previews: any[] = [await service.reimport('source', options), await service.append('source', options)]
  for (const preview of previews) {
    expect(preview.columnMismatch).toBe(true)
    expect(preview.valid).toBe(false)
    expect(preview.errors).toHaveLength(1)
    expect(preview.errors[0].reason).toContain('列结构与当前基础数据表不一致')
    expect(preview.errors[0].reason).toContain('导入数据表')
    expect(preview.errors.some((item: any) => item.reason.includes('文件内重复'))).toBe(false)
    expect(preview.summary).toBeNull()
    expect(preview.fileColumns).toEqual(['编码'])
    expect(preview.tableColumns).toEqual(['药品编码', '药品名称'])
    expect(preview.rowCount).toBe(3)
  }

  const commit = service.reimport('source', { ...options, dryRun: false })
  await expect(commit).rejects.toThrow('列结构与当前基础数据表不一致')
  expect(minio.put).not.toHaveBeenCalled()
})

it('首次导入可按取消的列裁剪表头与行数据，全部取消时拒绝', async () => {
  const minio: any = { put: jest.fn() }
  const service = new ReferenceImportService({ existsBy: async () => false } as any, {} as any, {} as any, {} as any, {} as any, {} as any, minio, {} as any)
  const options = {
    ...file([['编码', '名称', '备注'], ['A1', '甲', 'x'], ['', '', 'y']]),
    dryRun: true,
    excludeColumns: ['备注'],
  }

  const preview: any = await service.importNew({}, options)
  expect(preview.valid).toBe(true)
  expect(preview.fileColumns).toEqual(['编码', '名称', '备注'])
  expect(preview.excludedColumns).toEqual(['备注'])
  expect(preview.columns).toEqual(['编码', '名称'])
  expect(preview.columnCount).toBe(2)
  // 第二行去掉备注后整行为空，按空行跳过，不会撞成「文件内重复」
  expect(preview.rowCount).toBe(1)

  const all = { ...options, dryRun: false, excludeColumns: ['编码', '名称', '备注'] }
  await expect(service.importNew({}, all)).rejects.toThrow('至少保留一列')
  expect(minio.put).not.toHaveBeenCalled()
})

it('首次导入提交时，取消的列不建列也不写入行数据', async () => {
  const inserted: Array<{ entity: any, payload: any }> = []
  const manager = {
    insert: jest.fn(async (entity: any, payload: any) => { inserted.push({ entity, payload }) }),
    update: jest.fn(),
    query: jest.fn(async () => []),
  }
  const dataSource: any = { transaction: async (action: any) => action(manager) }
  const qb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getExists: jest.fn(async () => false) }
  const sources: any = { existsBy: async () => false, createQueryBuilder: () => qb }
  const sourceService: any = {
    recountStats: jest.fn(async () => ({ rowCount: 1 })),
    writeLog: jest.fn(),
    detail: jest.fn(async () => ({ id: 'new-source' })),
  }
  const tagService: any = { touch: jest.fn() }
  const minio: any = { put: jest.fn() }
  const service = new ReferenceImportService(sources, {} as any, {} as any, dataSource, sourceService, tagService, minio, {} as any)

  await service.importNew({ name: '学校清单' }, {
    ...file([['学校名称', '学校代码', '内部备注'], ['一中', 'S1', 'x'], ['', '', 'y']]),
    dryRun: false,
    excludeColumns: ['内部备注'],
  })

  const columnInsert = inserted.find(item => item.entity === ReferenceColumnEntity)!
  expect(columnInsert.payload.map((column: any) => column.label)).toEqual(['学校名称', '学校代码'])
  expect(columnInsert.payload.map((column: any) => column.ord)).toEqual([0, 1])
  const rowInsert = inserted.find(item => item.entity === ReferenceRowEntity)!
  expect(rowInsert.payload).toHaveLength(1)
  expect(rowInsert.payload[0].cells).toEqual({ 0: '一中', 1: 'S1' })
})
