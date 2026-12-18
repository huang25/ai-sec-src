import { ReferenceColumnService } from './column.service'
import { ReferenceRowService } from './row.service'

function setup() {
  const column: any = {
    id: 'col-1',
    sourceId: 'src-1',
    label: '技能名称',
    aliases: [],
    ord: 0,
    active: true,
    present: true,
    deleted: false,
  }
  const columns: any = {
    findOne: jest.fn(async () => column),
    count: jest.fn(async () => 2),
    find: jest.fn(async () => []),
  }
  const save = jest.fn(async () => column)
  const manager: any = {
    getRepository: () => ({ save }),
  }
  const dataSource: any = {
    getRepository: jest.fn(),
    transaction: jest.fn(async (callback: (em: any) => Promise<unknown>) => callback(manager)),
  }
  const sourceService: any = {
    withWriteLock: jest.fn(async (_id, action) => action()),
    getOrFail: jest.fn(async () => ({ id: 'src-1', currentVersionId: 'ver-1' })),
    writeLog: jest.fn(async () => undefined),
    writeRecoveryLog: jest.fn(async () => undefined),
  }

  const service = new ReferenceColumnService(columns, dataSource, sourceService)
  return { service, column, columns, save, dataSource, sourceService }
}

it('历史软删列仍从列表、搜索和编辑回执中隐藏', async () => {
  const { column, columns, dataSource, sourceService } = setup()
  column.deleted = true
  const source = { id: 'src-1', currentVersionId: 'ver-1' }
  const remaining = { id: 'col-2', label: '编号', ord: 1, active: true, deleted: false }
  columns.find.mockImplementation(async ({ where }) =>
    [column, remaining].filter(item => where.deleted === undefined || item.deleted === where.deleted))
  const current = { id: 'row-1', sourceId: source.id, versionId: 'ver-1', cells: { 0: '当前值', 1: '001' }, manualColumns: ['0', '1'] }
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn(async () => [[current], 1]),
  }
  const rows: any = {
    createQueryBuilder: () => qb,
    findOne: async () => current,
  }
  const maintenance = new ReferenceRowService(rows, columns, dataSource, sourceService)

  const { items: [listed] } = await maintenance.list(source.id, { keyword: '001' })
  expect(listed.cells).toEqual({ 'col-2': '001' })
  expect(listed.manualColumns).toEqual(['col-2'])
  expect((await maintenance.update(source.id, current.id, { changes: { 'col-1': '禁止写入' } }, 1)).cells).toEqual({ 'col-2': '001' })
  expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('cell.value ILIKE :kw'), { cellKeys: ['1'], kw: '%001%' })
  expect(current.manualColumns).toEqual(['0', '1'])
})

it.each(['single', 'batch'])('%s 拒绝停用最后一个有效列', async (mode) => {
  const { service, column, columns, save } = setup()
  columns.count.mockResolvedValue(1)
  columns.find.mockResolvedValue([column, { id: 'col-2', ord: 1, active: false }])
  const action = mode === 'single'
    ? service.updateColumn('src-1', column.id, { active: false }, 1)
    : service.updateActiveBatch('src-1', [{ columnId: column.id, active: false }])

  await expect(action).rejects.toThrow('至少保留一列有效')
  expect(save).not.toHaveBeenCalled()
})

it.each(['single', 'batch'])('%s 有效列开关保存状态且无需检查数据行或写审计', async (mode) => {
  const { service, column, columns, save, dataSource, sourceService } = setup()
  columns.find.mockResolvedValue([column, { id: 'col-2', ord: 1, active: true }])

  if (mode === 'single')
    await service.updateColumn('src-1', column.id, { active: false }, 1)
  else
    await service.updateActiveBatch('src-1', [{ columnId: column.id, active: false }])

  expect(column.active).toBe(false)
  expect(save).toHaveBeenCalledTimes(1)
  expect(dataSource.getRepository).not.toHaveBeenCalled()
  expect(sourceService.writeLog).not.toHaveBeenCalled()
  expect(sourceService.writeRecoveryLog).not.toHaveBeenCalled()
})

it('同时改名和切换有效列时只审计名称变化', async () => {
  const { service, column, columns, sourceService } = setup()
  const qb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getExists: jest.fn(async () => false) }
  columns.createQueryBuilder = () => qb
  columns.find.mockResolvedValue([column, { id: 'col-2', ord: 1, active: true }])

  await service.updateColumn('src-1', column.id, { active: false, label: '新名称' }, 1)

  expect(column.active).toBe(false)
  expect(sourceService.writeLog).toHaveBeenCalledWith(expect.objectContaining({
    before: { label: '技能名称' },
    after: { label: '新名称' },
  }))
})
