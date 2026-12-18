import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { IsNull } from 'typeorm'
import * as XLSX from 'xlsx'

import { DrugService } from './drug.service'

jest.mock('./pdf-render.service', () => ({ PdfRenderService: class {} }))

describe('药品识别产物回填路径', () => {
  const draft = { schema: 'form-data.v1', fields: [{ code: 'genericName', value: '测试药品' }] }
  const content = Buffer.from(JSON.stringify(draft)).toString('base64')

  function fixture(
    resources: Array<Record<string, unknown>>,
    options: { ruleMissing?: boolean, artifacts?: Record<string, any> } = {},
  ) {
    const readArtifactByPath = jest.fn(async (_runId: string, path: string) => {
      if (options.ruleMissing && !path.includes('reported'))
        throw new NotFoundException('产物不存在')
      const payload = options.artifacts?.[path] ?? draft
      return {
        path,
        size: content.length,
        sha256: 'sha256',
        content: Buffer.from(JSON.stringify(payload)).toString('base64'),
      }
    })
    const service = Object.create(DrugService.prototype) as DrugService
    Object.assign(service, { workflows: { readArtifactByPath } })
    const run = { authorizationSnapshot: { resources }, result: { artifacts: Object.keys(options.artifacts ?? {}) } } as any
    const drug = { fileKey: 'netdisk/pharmacy/20/b.pdf', sourceFileName: '甲.pdf', name: '甲' } as any
    return { service, run, drug, readArtifactByPath }
  }

  it('历史单份快照无对象键时仍从 case01/draft.flat.json 读取', async () => {
    const f = fixture([{ id: 'r1' }])
    expect(await (f.service as any).loadRunDraft('run', f.run, f.drug)).toEqual(draft)
    expect(f.readArtifactByPath).toHaveBeenCalledWith('run', 'case01/draft.flat.json')
  })

  it('新单份任务按资源 ID 子目录读取', async () => {
    const f = fixture([{ id: 'r1', objectKey: 'netdisk/pharmacy/20/b.pdf' }])
    expect(await (f.service as any).loadRunDraft('run', f.run, f.drug)).toEqual(draft)
    expect(f.readArtifactByPath).toHaveBeenCalledWith('run', 'case01/r1/draft.flat.json')
  })

  it('批量任务按药品对象键定位自己的资源 ID 产物，与快照顺序无关', async () => {
    const f = fixture([
      { id: 'r2', objectKey: 'netdisk/pharmacy/20/b.pdf' },
      { id: 'r1', objectKey: 'netdisk/pharmacy/20/a.pdf' },
    ])
    expect(await (f.service as any).loadRunDraft('run', f.run, f.drug)).toEqual(draft)
    expect(f.readArtifactByPath).toHaveBeenCalledWith('run', 'case01/r2/draft.flat.json')
  })

  it('批量快照缺少对象键映射时明确报错，不误读单份产物', async () => {
    const f = fixture([{ id: 'r1' }, { id: 'r2' }])
    await expect((f.service as any).loadRunDraft('run', f.run, f.drug)).rejects.toThrow('请重新识别')
    expect(f.readArtifactByPath).not.toHaveBeenCalled()
  })

  it('规则路径缺失但上报产物按 source 精确匹配时回退成功', async () => {
    const matched = { schema: 'form-data.v1', source: ' 甲.pdf ', fields: [{ code: 'genericName', value: '回退命中' }] }
    const f = fixture([{ id: 'r1', objectKey: 'netdisk/pharmacy/20/b.pdf' }], {
      ruleMissing: true,
      artifacts: {
        'case01/file-1/draft.flat.json': { schema: 'form-data.v1', source: '乙.pdf', fields: [] },
        'case01/reported/draft.flat.json': matched,
      },
    })
    expect(await (f.service as any).loadRunDraft('run', f.run, f.drug)).toEqual(matched)
  })

  it('回退时 source 为空的产物不参与匹配', async () => {
    const f = fixture([{ id: 'r1', objectKey: 'netdisk/pharmacy/20/b.pdf' }], {
      ruleMissing: true,
      artifacts: { 'case01/reported/draft.flat.json': { schema: 'form-data.v1', fields: [] } },
    })
    await expect((f.service as any).loadRunDraft('run', f.run, f.drug)).rejects.toThrow('未找到药品')
  })

  it('回退时 source 不匹配则拒绝，避免张冠李戴', async () => {
    const f = fixture([{ id: 'r1', objectKey: 'netdisk/pharmacy/20/b.pdf' }], {
      ruleMissing: true,
      artifacts: { 'case01/reported/draft.flat.json': { schema: 'form-data.v1', source: '乙.pdf', fields: [] } },
    })
    await expect((f.service as any).loadRunDraft('run', f.run, f.drug)).rejects.toThrow('未找到药品')
  })
})

describe('药品识别产物 source 归属校验', () => {
  function fixture(sourceValues: string[], resources: Array<Record<string, unknown>> = []) {
    const service = Object.create(DrugService.prototype) as DrugService
    const find = jest.fn(async ({ where }: any) => sourceValues
      .map((sourceFileName, i) => ({ id: `drug-${i + 1}`, sourceFileName }))
      .filter(row => row.sourceFileName === where.sourceFileName))
    Object.assign(service, { drugs: { find }, logger: { warn: jest.fn() } })
    const drug = { id: 'drug-a', piRunId: 'run', sourceFileName: '甲.pdf', fileKey: 'netdisk/pharmacy/20/a.pdf' } as any
    const run = { authorizationSnapshot: { resources } } as any
    return { service, drug, find, run }
  }

  it('source 与当前药品文件名一致时直接归属当前药品', async () => {
    const f = fixture([])
    const target = await (f.service as any).resolveDraftTarget(f.drug, { source: ' 甲.pdf ' }, f.run)
    expect(target).toBe(f.drug)
    expect(f.find).not.toHaveBeenCalled()
  })

  it('source 为本药品沙箱输入文件名（资源 ID 名）时归属当前药品', async () => {
    const f = fixture([], [
      { id: 'r-other', name: 'other-id.pdf', objectKey: 'netdisk/pharmacy/20/b.pdf' },
      { id: 'r-a', name: '0a441462-cd37.pdf', objectKey: 'netdisk/pharmacy/20/a.pdf' },
    ])
    const target = await (f.service as any).resolveDraftTarget(f.drug, { source: ' 0a441462-cd37.pdf ' }, f.run)
    expect(target).toBe(f.drug)
    expect(f.find).not.toHaveBeenCalled()
  })

  it('source 为别的药品的资源 ID 名时仍走文件名匹配，不误归属当前药品', async () => {
    const f = fixture([], [
      { id: 'r-other', name: 'other-id.pdf', objectKey: 'netdisk/pharmacy/20/b.pdf' },
      { id: 'r-a', name: '0a441462-cd37.pdf', objectKey: 'netdisk/pharmacy/20/a.pdf' },
    ])
    await expect((f.service as any).resolveDraftTarget(
      f.drug,
      { source: 'other-id.pdf' },
      f.run,
    )).rejects.toThrow('无法在本批次中唯一确定归属')
    expect(f.find).toHaveBeenCalled()
  })

  it('source 为空时跳过校验，兼容旧版产物', async () => {
    const f = fixture([])
    expect(await (f.service as any).resolveDraftTarget(f.drug, { source: '  ' })).toBe(f.drug)
    expect(await (f.service as any).resolveDraftTarget(f.drug, {})).toBe(f.drug)
    expect(f.find).not.toHaveBeenCalled()
  })

  it('source 指向同批另一份文件时按精确文件名纠正归属', async () => {
    const f = fixture(['甲.pdf', '乙.pdf'])
    const target = await (f.service as any).resolveDraftTarget(f.drug, { source: '乙.pdf' })
    expect(target.id).toBe('drug-2')
    expect(f.find).toHaveBeenCalledWith({
      where: { piRunId: 'run', sourceFileName: '乙.pdf' },
      order: { createdAt: 'ASC' },
    })
  })

  it('source 繁简混排原样精确匹配，不做繁简转换', async () => {
    const f = fixture(['復安欣_東北.pdf'])
    const target = await (f.service as any).resolveDraftTarget(f.drug, { source: '復安欣_東北.pdf' })
    expect(target.id).toBe('drug-1')
  })

  it('source 不匹配任何同批药品时报错拒绝入库', async () => {
    const f = fixture([])
    await expect((f.service as any).resolveDraftTarget(f.drug, { source: '陌生.pdf' })).rejects.toThrow('无法在本批次中唯一确定归属')
  })

  it('source 匹配到多份同名药品时报错而非猜测', async () => {
    const f = fixture(['乙.pdf', '乙.pdf'])
    await expect((f.service as any).resolveDraftTarget(f.drug, { source: '乙.pdf' })).rejects.toThrow('无法在本批次中唯一确定归属')
  })
})

describe('最后操作时间信息（复用审核日志 pharmacy_review_logs）', () => {
  /** pass 日志的 node 是流转后节点：quality 的通过日志来自 goods，it 的来自 quality */
  const rows = [
    { drugId: 'drug-1', node: 'quality', action: 'pass', reviewedAt: '2026-11-24T02:00:00.000Z' },
    { drugId: 'drug-1', node: 'it', action: 'pass', reviewedAt: '2026-11-25T03:00:00.000Z' },
    { drugId: 'drug-2', node: 'quality', action: 'pass', reviewedAt: '2026-11-20T01:00:00.000Z' },
  ]

  function service() {
    return Object.create(DrugService.prototype) as any
  }

  it('pass 日志反推操作节点：quality→goods、it→quality，并取最近一次', () => {
    const info = service().reviewedInfoFromRows(rows)
    expect(info.get('drug-1')).toEqual({ reviewedNode: 'quality', reviewedAt: '2026-11-25T03:00:00.000Z' })
    expect(info.get('drug-2')).toEqual({ reviewedNode: 'goods', reviewedAt: '2026-11-20T01:00:00.000Z' })
  })

  it('暂存/驳回的 node 就是操作节点，且计入最后操作时间', () => {
    const info = service().reviewedInfoFromRows([
      { drugId: 'drug-3', node: 'quality', action: 'save', reviewedAt: '2026-11-26T01:00:00.000Z' },
      { drugId: 'drug-4', node: 'goods', action: 'reject', reviewedAt: '2026-11-26T02:00:00.000Z' },
    ])
    expect(info.get('drug-3')).toEqual({ reviewedNode: 'quality', reviewedAt: '2026-11-26T01:00:00.000Z' })
    expect(info.get('drug-4')).toEqual({ reviewedNode: 'goods', reviewedAt: '2026-11-26T02:00:00.000Z' })
  })

  it('无记录时返回空', () => {
    expect(service().reviewedInfoFromRows([]).size).toBe(0)
  })
})

describe('入库队列口径（管理员 / IT 终审视角）', () => {
  function fixture() {
    const where: string[] = []
    const order: string[] = []
    const qb: any = {
      where: (sql: string) => {
        where.push(sql)
        return qb
      },
      andWhere: (sql: string) => {
        where.push(sql)
        return qb
      },
      orderBy: (sql: string) => {
        order.push(sql)
        return qb
      },
      skip: () => qb,
      take: () => qb,
      getManyAndCount: async () => [[], 0],
    }
    const service = Object.create(DrugService.prototype) as any
    Object.assign(service, {
      drugs: { createQueryBuilder: () => qb, find: jest.fn(async () => []) },
      dictItems: { listByCode: jest.fn(async () => []) },
      logger: { warn: jest.fn() },
    })
    return { service, where, order }
  }

  it('管理员「待入库」按非 stored 节点区分', async () => {
    const f = fixture()
    const page = await f.service.paginate(1, ['admin'], { page: 1, pageSize: 10, storeState: 'toStore' })
    expect(page.total).toBe(0)
    expect(f.where).toContain(`d.node <> 'stored'`)
    expect(f.order).toContain('d.created_at')
  })

  it('管理员「已入库」按 stored 节点区分，并按更新时间排序', async () => {
    const f = fixture()
    await f.service.paginate(1, ['admin'], { page: 1, pageSize: 10, storeState: 'inStore' })
    expect(f.where).toContain(`d.node = 'stored'`)
    expect(f.order).toContain('d.updated_at')
  })

  it('it 角色仍限自己节点（it / stored）后再按入库状态区分', async () => {
    const f = fixture()
    await f.service.paginate(1, ['it'], { page: 1, pageSize: 10, storeState: 'toStore' })
    expect(f.where).toContain('d.node IN (:...myNodes)')
    expect(f.where).toContain(`d.node <> 'stored'`)
  })

  it('全量口径（scope=all）不按队列收敛：部门角色也能列出全部药品', async () => {
    const f = fixture()
    await f.service.paginate(1, ['quality'], { page: 1, pageSize: 200, status: 'all', scope: 'all' })
    expect(f.where).toEqual(['d.deletedAt IS NULL'])
    expect(f.order).toContain('d.created_at')
  })

  it('列表行带上生产企业，供「切换药品」下拉区分同名药品', async () => {
    const items = [
      { id: 'drug-a', name: '碳酸镧咀嚼片' },
      { id: 'drug-b', name: '碳酸镧咀嚼片' },
    ]
    const qb: any = {
      where: () => qb,
      andWhere: () => qb,
      orderBy: () => qb,
      skip: () => qb,
      take: () => qb,
      getManyAndCount: async () => [items, 2],
    }
    const service = Object.create(DrugService.prototype) as any
    Object.assign(service, {
      drugs: {
        createQueryBuilder: () => qb,
        // 两个同名药品里只有第一个识别出了生产企业；值带首尾空格要 trim
        find: jest.fn(async () => [
          { id: 'drug-a', formData: { fields: [{ code: 'manufacturer', value: ' 湖南某制药有限公司 ' }] } },
          { id: 'drug-b', formData: { fields: [] } },
        ]),
      },
      dictItems: { listByCode: jest.fn(async () => []) },
      syncRecognition: jest.fn(async () => undefined),
      logger: { warn: jest.fn() },
    })

    const page = await service.paginate(1, ['admin'], { page: 1, pageSize: 10, status: 'all', scope: 'all' })

    expect(page.items.map((item: any) => item.manufacturer)).toEqual(['湖南某制药有限公司', ''])
  })

  it('全量口径仍支持状态筛选', async () => {
    const f = fixture()
    await f.service.paginate(1, ['quality'], { page: 1, pageSize: 200, status: '已识别', scope: 'all' })
    expect(f.where).toContain('d.status = :status')
    expect(f.where).not.toContain('d.node IN (:...myNodes)')
  })
})

describe('列表时间筛选（导入时间）', () => {
  function fixture() {
    const clauses: Array<{ sql: string, params?: Record<string, unknown> }> = []
    const qb: any = {
      where: (sql: string) => {
        clauses.push({ sql })
        return qb
      },
      andWhere: (sql: string, params?: Record<string, unknown>) => {
        clauses.push({ sql, params })
        return qb
      },
      orderBy: () => qb,
      skip: () => qb,
      take: () => qb,
      getManyAndCount: async () => [[], 0],
    }
    const service = Object.create(DrugService.prototype) as any
    Object.assign(service, {
      drugs: { createQueryBuilder: () => qb, find: jest.fn(async () => []) },
      dictItems: { listByCode: jest.fn(async () => []) },
      logger: { warn: jest.fn() },
    })
    return { service, clauses }
  }

  it('起止日按北京时间切日为半开区间（含首尾两天）', async () => {
    const f = fixture()
    await f.service.paginate(1, ['admin'], { page: 1, pageSize: 10, startDate: '2026-11-01', endDate: '2026-11-30' })
    const from = f.clauses.find(item => item.sql.includes('created_at >='))
    const to = f.clauses.find(item => item.sql.includes('created_at <'))
    // 11-01 00:00 (+08:00) = 10-31T16:00Z；12-01 00:00 (+08:00) = 11-30T16:00Z
    expect((from?.params?.createdFrom as Date).toISOString()).toBe('2026-10-31T16:00:00.000Z')
    expect((to?.params?.createdTo as Date).toISOString()).toBe('2026-11-30T16:00:00.000Z')
  })

  it('只传一端时只加对应边界', async () => {
    const onlyEnd = fixture()
    await onlyEnd.service.paginate(1, ['admin'], { page: 1, pageSize: 10, endDate: '2026-11-30' })
    expect(onlyEnd.clauses.some(item => item.sql.includes('created_at >='))).toBe(false)
    expect(onlyEnd.clauses.some(item => item.sql.includes('created_at <'))).toBe(true)

    const onlyStart = fixture()
    await onlyStart.service.paginate(1, ['admin'], { page: 1, pageSize: 10, startDate: '2026-11-01' })
    expect(onlyStart.clauses.some(item => item.sql.includes('created_at >='))).toBe(true)
    expect(onlyStart.clauses.some(item => item.sql.includes('created_at <'))).toBe(false)
  })

  it('开始日晚于结束日直接报错，不进入查询', async () => {
    const f = fixture()
    await expect(f.service.paginate(1, ['admin'], { page: 1, pageSize: 10, startDate: '2026-12-02', endDate: '2026-11-01' }))
      .rejects
      .toThrow('开始日期不能晚于结束日期')
    expect(f.clauses).toHaveLength(1)
  })
})

describe('操作记录（review-logs）', () => {
  function fixture() {
    const logs = [
      { id: 3, drugId: 'drug-1', node: 'it', action: 'pass', operatorId: 9, comment: null, createdAt: new Date('2026-11-25T03:00:00.000Z') },
      { id: 2, drugId: 'drug-1', node: 'quality', action: 'save', operatorId: 8, comment: null, createdAt: new Date('2026-11-24T05:00:00.000Z') },
      { id: 1, drugId: 'drug-1', node: 'goods', action: 'reject', operatorId: 7, comment: '缺规格', createdAt: new Date('2026-11-23T01:00:00.000Z') },
    ]
    const findAndCount = jest.fn(async (_options?: any) => [logs, logs.length] as [typeof logs, number])
    const service = Object.create(DrugService.prototype) as any
    Object.assign(service, {
      drugs: { findOne: jest.fn(async () => ({ id: 'drug-1' })) },
      reviewLogs: { findAndCount },
      users: { getDisplayNamesByIds: jest.fn(async () => new Map([[9, '张三'], [8, '李四'], [7, '王五']])) },
    })
    return { service, findAndCount }
  }

  it('通过日志的节点反推为操作节点，暂存/驳回保留原节点', async () => {
    const { service } = fixture()
    const page = await service.listReviewLogs(1, 'drug-1', 1, 10)
    expect(page.items[0]).toMatchObject({ action: 'pass', node: 'quality', operatorName: '张三' })
    expect(page.items[1]).toMatchObject({ action: 'save', node: 'quality', operatorName: '李四' })
    expect(page.items[2]).toMatchObject({ action: 'reject', node: 'goods', operatorName: '王五', comment: '缺规格' })
    expect(page).toMatchObject({ total: 3, page: 1, pageSize: 10 })
  })

  it('只返回弹窗需要的字段（不含字段快照），并按分页取数', async () => {
    const { service, findAndCount } = fixture()
    const page = await service.listReviewLogs(1, 'drug-1', 2, 20)
    expect(page.items[0]).not.toHaveProperty('fieldSnapshot')
    expect(findAndCount.mock.calls[0][0]).toMatchObject({ take: 20, skip: 20 })
  })
})

describe('药品软删除', () => {
  function fixture(node: string) {
    const service = Object.create(DrugService.prototype) as DrugService
    const drug = { id: 'drug-1', tenantId: 't1', node, name: '测试药品' } as any
    const findOne = jest.fn(async () => drug)
    const drugUpdate = jest.fn(async () => ({ affected: 1 }))
    const materialUpdate = jest.fn(async () => ({ affected: 2 }))
    const insert = jest.fn(async () => ({}))
    Object.assign(service, {
      drugs: { findOne, update: drugUpdate },
      materials: { update: materialUpdate },
      reviewLogs: { insert },
      logger: { warn: jest.fn(), error: jest.fn() },
    })
    return { service, drug, drugUpdate, materialUpdate, insert }
  }

  it('goods 节点带 goods 角色可软删，并连带软删名下资料、写删除日志', async () => {
    const f = fixture('goods')
    expect(await f.service.remove(20, ['goods'], 'drug-1')).toEqual({ id: 'drug-1' })
    expect(f.drugUpdate).toHaveBeenCalledWith(
      { id: 'drug-1', tenantId: 't1', deletedAt: expect.anything() },
      expect.objectContaining({ deletedBy: 20 }),
    )
    expect(f.materialUpdate).toHaveBeenCalledWith(
      { drugId: 'drug-1', tenantId: 't1', deletedAt: expect.anything() },
      expect.objectContaining({ deletedBy: 20 }),
    )
    expect(f.insert).toHaveBeenCalledWith(expect.objectContaining({ action: 'delete', drugId: 'drug-1', operatorId: 20 }))
  })

  it('admin 可在 goods 节点删除', async () => {
    const f = fixture('goods')
    await expect(f.service.remove(20, ['admin'], 'drug-1')).resolves.toEqual({ id: 'drug-1' })
  })

  it('stored（已入库）药品不可删除', async () => {
    const f = fixture('stored')
    await expect(f.service.remove(20, ['admin'], 'drug-1')).rejects.toThrow('已入库的药品不可删除')
    expect(f.drugUpdate).not.toHaveBeenCalled()
  })

  it('非 goods 节点带对应角色可删除，删除日志记录当前节点', async () => {
    const f = fixture('quality')
    await expect(f.service.remove(20, ['quality'], 'drug-1')).resolves.toEqual({ id: 'drug-1' })
    expect(f.drugUpdate).toHaveBeenCalled()
    expect(f.insert).toHaveBeenCalledWith(expect.objectContaining({ action: 'delete', node: 'quality' }))
  })

  it('非 goods 节点但无该节点角色不可删除', async () => {
    const f = fixture('quality')
    await expect(f.service.remove(20, ['goods'], 'drug-1')).rejects.toThrow('仅该节点对应角色可操作')
    expect(f.drugUpdate).not.toHaveBeenCalled()
  })
})

describe('药品导出', () => {
  function fixture(drugs: any[], items: any[]) {
    const service = Object.create(DrugService.prototype) as DrugService
    const find = jest.fn(async () => drugs)
    Object.assign(service, {
      drugs: { find },
      dictItems: { listByCode: jest.fn(async () => items) },
    })
    return { service, find }
  }

  it('导出的查询条件过滤已软删除数据', async () => {
    const f = fixture([], [{ label: '药品名称', value: 'drugName', status: 1 }])
    await f.service.exportDrugs(['admin'])
    expect(f.find).toHaveBeenCalledWith({
      where: { status: '已识别', node: 'it', deletedAt: IsNull() },
      order: { createdAt: 'DESC' },
    })
  })

  it('只导出查询返回的未删除药品', async () => {
    const f = fixture(
      [{
        id: 'drug-1',
        formData: { fields: [
          { code: 'drugName', value: '未删除药品' },
          { code: 'other', value: 1 },
        ] },
      }],
      [{ label: '药品名称', value: 'drugName', status: 1 }],
    )
    const { content } = await f.service.exportDrugs(['admin'])
    const rows = XLSX.utils.sheet_to_json(XLSX.read(content, { type: 'buffer' }).Sheets['药品导出'], { header: 1 }) as any[][]
    expect(rows).toEqual([['药品名称'], ['未删除药品']])
  })

  it('无 admin/it 角色不可导出', async () => {
    const f = fixture([], [{ label: '药品名称', value: 'drugName', status: 1 }])
    await expect(f.service.exportDrugs(['goods'])).rejects.toThrow('可导出药品数据')
    expect(f.find).not.toHaveBeenCalled()
  })
})

describe('药品识别模式写入 task 提示词', () => {
  function fixture() {
    const service = Object.create(DrugService.prototype) as any
    const submit = jest.fn(async (_payload: { task: string }) => ({ id: 'run-1' }))
    const register = jest.fn(async () => ({ id: 'res-1', name: 'r-1.pdf' }))
    const save = jest.fn(async () => {})
    Object.assign(service, {
      resources: { register },
      workflows: { submit },
      drugs: { save },
    })
    const drug = { id: 'drug-1', fileKey: 'netdisk/pharmacy/20/a.pdf', sourceFileName: '甲.pdf', name: '甲' }
    const submittedTask = () => (submit.mock.calls[0][0] as { task: string }).task
    return { service, submit, register, save, drug, submittedTask }
  }

  it('fast 模式在 task 首行写入 识别模式：fast', async () => {
    const f = fixture()
    await f.service.submitRecognitionMany([f.drug], 20, 'fast')
    expect(f.submittedTask().split('\n')[0]).toBe('识别模式：fast')
  })

  it('precise 模式在 task 首行写入 识别模式：precise', async () => {
    const f = fixture()
    await f.service.submitRecognitionMany([f.drug], 20, 'precise')
    expect(f.submittedTask().split('\n')[0]).toBe('识别模式：precise')
  })
})

describe('批量导入按 5 份一组提交识别工作流', () => {
  const pdf = (name: string) => ({ buffer: Buffer.from('%PDF-1.4 测试'), fileName: name, mimetype: 'application/pdf', size: 12 })

  /** failAtBatch：让第 N 次 submit 抛错，用于验证单组失败不影响其它组 */
  function fixture(failAtBatch?: number, existingNames: string[] = []) {
    const service = Object.create(DrugService.prototype) as any
    const rows = new Map<string, any>()
    let seq = 0
    let batch = 0
    const submit = jest.fn(async (_payload: { resource_ids: string[] }) => {
      batch++
      if (failAtBatch && batch === failAtBatch)
        throw new Error('平台不可用')
      return { id: `run-${batch}` }
    })
    const update = jest.fn(async (_criteria: { id: string }, _patch: { ocrError?: string }) => ({}))
    const insertReviewLog = jest.fn(async (_row: Record<string, unknown>) => ({}))
    Object.assign(service, {
      reviewLogs: { insert: insertReviewLog },
      scope: { resolve: jest.fn(async () => ({ tenantId: 7 })) },
      minio: { put: jest.fn(async () => {}) },
      pdfRender: { getPageCount: jest.fn(async () => 3) },
      drugs: {
        insert: jest.fn(async (row: any) => { rows.set(row.id, { ...row }) }),
        findOne: jest.fn(async ({ where }: any) => rows.get(where.id)),
        // 导入去重会先取全部未删除药品名
        find: jest.fn(async () => existingNames.map(name => ({ name }))),
        save: jest.fn(async () => ({})),
        update,
      },
      materials: { findOne: jest.fn(async () => null), insert: jest.fn(async () => ({})) },
      resources: { register: jest.fn(async () => ({ id: `res-${++seq}`, name: `r-${seq}.pdf` })) },
      workflows: { submit },
      nodeLabel: jest.fn(async () => '商品部录入'),
      logger: { error: jest.fn() },
    })
    return { service, submit, update, insertReviewLog }
  }

  it('导入建档时写一条「导入」操作记录（节点=商品部录入，操作人=导入人）', async () => {
    const f = fixture()
    await f.service.importPdf([pdf('甲.pdf'), pdf('乙.pdf')], 20, ['admin'])

    expect(f.insertReviewLog).toHaveBeenCalledTimes(2)
    expect(f.insertReviewLog.mock.calls[0][0]).toMatchObject({
      tenantId: 7,
      node: 'goods',
      action: 'import',
      operatorId: 20,
    })
  })

  it('12 份 PDF 分 3 组提交，每组一个工作流运行', async () => {
    const f = fixture()
    const files = Array.from({ length: 12 }, (_, index) => pdf(`药品${index + 1}.pdf`))
    const { items: imported } = await f.service.importPdf(files, 20, ['admin'], 'fast')

    expect(f.submit).toHaveBeenCalledTimes(3)
    expect(f.submit.mock.calls.map(([payload]) => payload.resource_ids.length)).toEqual([5, 5, 2])
    expect(imported).toHaveLength(12)
    expect(imported.every(item => item.status === '识别中' && item.pages === 3 && !item.recognizeError)).toBe(true)
    expect(new Set(imported.map(item => item.runId)).size).toBe(3)
    // 前 5 份同一个运行，第 6 份换到下一组
    expect(imported[0].runId).toBe(imported[4].runId)
    expect(imported[4].runId).not.toBe(imported[5].runId)
  })

  it('某一组提交失败只影响该组，其余组照常提交', async () => {
    const f = fixture(2)
    const files = Array.from({ length: 12 }, (_, index) => pdf(`药品${index + 1}.pdf`))
    const { items: imported } = await f.service.importPdf(files, 20, ['admin'], 'precise')

    expect(f.submit).toHaveBeenCalledTimes(3)
    const failed = imported.filter(item => item.recognizeError)
    expect(failed).toHaveLength(5)
    expect(failed.map(item => item.status)).toEqual(Array.from({ length: 5 }, () => '待识别'))
    expect(imported[0].status).toBe('识别中')
    expect(imported[11].status).toBe('识别中')
    expect(f.update).toHaveBeenCalledTimes(5)
    expect(f.update.mock.calls[0][1].ocrError).toContain('平台不可用')
  })

  // ---- 按文件名去重（与全平台未删除药品比较）----
  it('已存在同名药品时跳过该文件，不建记录也不上传对象', async () => {
    const f = fixture(undefined, ['盐酸苯海拉明片'])
    const result = await f.service.importPdf([pdf('盐酸苯海拉明片.pdf'), pdf('阿莫西林胶囊.pdf')], 20, ['admin'])

    expect(result.items).toHaveLength(1)
    expect(result.skipped).toEqual([
      { fileName: '盐酸苯海拉明片.pdf', reason: expect.stringContaining('已存在同名药品') },
    ])
  })

  it('同一批次内文件名重复只保留第一份', async () => {
    const f = fixture()
    const result = await f.service.importPdf([pdf('同名药品.pdf'), pdf('同名药品.PDF')], 20, ['goods'])

    expect(result.items).toHaveLength(1)
    expect(result.skipped.map(item => item.fileName)).toEqual(['同名药品.PDF'])
  })

  it('比较时忽略首尾空白与大小写', async () => {
    const f = fixture(undefined, ['  Ayao  '])
    const result = await f.service.importPdf([pdf('ayao.pdf')], 20, ['admin'])

    expect(result.items).toHaveLength(0)
    expect(result.skipped[0].fileName).toBe('ayao.pdf')
  })

  it('全部同名时返回空 items，不抛错', async () => {
    const f = fixture(undefined, ['同名药品'])
    const result = await f.service.importPdf([pdf('同名药品.pdf')], 20, ['admin'])

    expect(result.items).toEqual([])
    expect(result.skipped).toHaveLength(1)
    expect(f.submit).not.toHaveBeenCalled()
  })

  // ---- 导入前查重（只读，供上传前提示）----
  it('查重返回库里已存在的同名文件及其原名，未命中的不返回', async () => {
    const f = fixture(undefined, ['  Ayao  ', '同名药品'])
    const result = await f.service.checkImportDuplicates(['ayao.pdf', '新药品.pdf', '同名药品.PDF'], ['admin'])

    expect(result.duplicates).toEqual([
      { fileName: 'ayao.pdf', existingName: '  Ayao  ' },
      { fileName: '同名药品.PDF', existingName: '同名药品' },
    ])
  })

  it('查重对非 admin/goods 角色拒绝，与导入同口径', async () => {
    const f = fixture()
    const task = f.service.checkImportDuplicates(['a.pdf'], ['quality'])

    await expect(task).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('查重不写库、不提交识别任务', async () => {
    const f = fixture(undefined, ['同名药品'])
    await f.service.checkImportDuplicates(['同名药品.pdf'], ['goods'])

    expect(f.submit).not.toHaveBeenCalled()
    expect(f.update).not.toHaveBeenCalled()
  })

  // ---- 识别状态懒回填：中断 / 缺失运行记录不再永久卡在「识别中」----
  describe('syncRecognition 终态回填', () => {
    function stuck(run: Record<string, unknown> | null, drugOverrides: Record<string, unknown> = {}) {
      const service = Object.create(DrugService.prototype) as any
      const drug: any = { id: 'drug-1', tenantId: 'user:27', status: '识别中', piRunId: 'run-1', ...drugOverrides }
      const save = jest.fn(async (row: any) => row)
      const workflows = { recoveryView: jest.fn((): Record<string, unknown> => ({ canResume: false, reason: '历史任务没有持久检查点，需要重新运行' })) }
      Object.assign(service, {
        drugs: { save, find: jest.fn(async () => []), findOne: jest.fn(async () => drug) },
        dataSource: { getRepository: () => ({ find: jest.fn(async () => (run ? [run] : [])) }) },
        workflows,
        logger: { error: jest.fn() },
      })
      return { service, drug, save, workflows }
    }

    const minutesAgo = (n: number) => new Date(Date.now() - n * 60 * 1000)

    it('中断且不可恢复 → 识别失败，并说明原因', async () => {
      const { service, drug, save } = stuck({
        id: 'run-1',
        status: 'interrupted',
        runtimeStateRef: null,
        interruptedAt: new Date(),
        updatedAt: new Date(),
      })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
      expect(drug.ocrError).toContain('已中断')
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('可恢复的中断也立即判失败（药品页没有继续入口，不留在识别中）', async () => {
      const { service, drug, save } = stuck({
        id: 'run-1',
        status: 'interrupted',
        runtimeStateRef: 'ckpt',
        interruptedAt: new Date(),
        updatedAt: new Date(),
      })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
      expect(drug.ocrError).toContain('已中断')
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('中断码映射成可读原因（额度不足）', async () => {
      const { service, drug } = stuck({
        id: 'run-1',
        status: 'interrupted',
        interruptionCode: 'RECOVERY_QUOTA_EXHAUSTED',
        runtimeStateRef: 'ckpt',
        interruptedAt: new Date(),
        updatedAt: new Date(),
      })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
      expect(drug.ocrError).toContain('额度不足')
    })

    it('恢复中且未超阈值 → 保持识别中（等续跑结果）', async () => {
      const { service, drug, save } = stuck({ id: 'run-1', status: 'recovering', interruptedAt: new Date(), updatedAt: new Date() })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别中')
      expect(save).not.toHaveBeenCalled()
    })

    it('恢复中超过 30 分钟无进展 → 兜底判失败', async () => {
      const old = minutesAgo(31)
      const { service, drug } = stuck({ id: 'run-1', status: 'recovering', interruptedAt: old, updatedAt: old })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
    })

    it('没有识别任务记录的「识别中」→ 判失败（原先永久卡住）', async () => {
      const { service, drug } = stuck(null, { piRunId: null })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
      expect(drug.ocrError).toContain('缺少识别任务记录')
    })

    it('运行记录查不到 → 判失败', async () => {
      const { service, drug } = stuck(null)

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别失败')
      expect(drug.ocrError).toContain('已丢失')
    })

    it('仍在运行 → 不动', async () => {
      const { service, drug, save } = stuck({ id: 'run-1', status: 'running', updatedAt: new Date() })

      await service.syncRecognition([drug])

      expect(drug.status).toBe('识别中')
      expect(save).not.toHaveBeenCalled()
    })
  })

  // ---- 品名改正后要同步药品名称：列表/页头/切换下拉都读 pharmacy_drugs.name ----
  describe('saveDraft 同步药品名称', () => {
    function fixture(fields: Array<{ code: string, value: unknown }>) {
      const drug: any = {
        id: 'drug-1',
        tenantId: 'user:27',
        node: 'quality',
        name: '汗迈颜照乳膏',
        formData: { schema: 'form-data.v1', fields },
      }
      const save = jest.fn(async (row: any) => row)
      const service = Object.create(DrugService.prototype) as any
      Object.assign(service, {
        scope: { resolve: jest.fn(async () => ({ tenantId: 'user:27', tenantIds: ['user:27'] })) },
        drugs: { findOne: jest.fn(async () => drug), save },
        reviewLogs: { insert: jest.fn(async () => ({})) },
        logger: { warn: jest.fn(), error: jest.fn() },
      })
      return { service, drug, save }
    }

    it('改品名后 name 同步成新值（去掉首尾空格）', async () => {
      const { service, drug, save } = fixture([
        { code: 'genericName', value: '汗迈颜照乳膏' },
        { code: 'spec', value: '15克:0.15克' },
      ])

      await service.saveDraft(1, ['quality'], 'drug-1', { genericName: ' 环吡酮胺乳膏 ' })

      expect(drug.name).toBe('环吡酮胺乳膏')
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('品名没改或清空时保留原名称，不把药品改成空名', async () => {
      const { service, drug } = fixture([{ code: 'genericName', value: '汗迈颜照乳膏' }])

      await service.saveDraft(1, ['quality'], 'drug-1', { genericName: '   ' })

      expect(drug.name).toBe('汗迈颜照乳膏')
    })
  })
})
