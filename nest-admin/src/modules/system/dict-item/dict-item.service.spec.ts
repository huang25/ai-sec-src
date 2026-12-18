import { BadRequestException } from '@nestjs/common'

import { DictItemService } from './dict-item.service'

jest.mock('~/helper/paginate', () => ({
  paginate: jest.fn(async () => ({ items: [], meta: {} })),
}))

function setup() {
  const qb: any = {
    orderBy: jest.fn(() => qb),
    where: jest.fn(() => qb),
    innerJoin: jest.fn(() => qb),
    andWhere: jest.fn(() => qb),
  }
  const repo: any = { createQueryBuilder: jest.fn(() => qb) }
  const service = new DictItemService(repo)
  return { service, repo, qb }
}

describe('dictItemService.page', () => {
  it('只给 code 时显式关联字典类型表按编码过滤', async () => {
    const { service, qb } = setup()

    await service.page({ page: 1, pageSize: 20, code: ' drug_category ' })

    expect(qb.where).toHaveBeenCalledWith({})
    expect(qb.innerJoin).toHaveBeenCalledWith('dict_item.type', 'dict_type')
    expect(qb.andWhere).toHaveBeenCalledWith('dict_type.code = :code', { code: 'drug_category' })
  })

  it('只给 typeId 时按类型 id 过滤，不建关联', async () => {
    const { service, qb } = setup()

    await service.page({ page: 1, pageSize: 20, typeId: 7 })

    expect(qb.where).toHaveBeenCalledWith({ type: { id: 7 } })
    expect(qb.innerJoin).not.toHaveBeenCalled()
  })

  it('同时给 code 与 typeId 时取交集，并保留 label 条件', async () => {
    const { service, qb } = setup()

    await service.page({ page: 1, pageSize: 20, typeId: 7, code: 'gender', label: '男' })

    const where = qb.where.mock.calls[0][0]
    expect(where.type).toEqual({ id: 7 })
    expect(where.label).toBeDefined()
    expect(qb.andWhere).toHaveBeenCalledWith('dict_type.code = :code', { code: 'gender' })
  })

  it('都不给时拒绝查询', async () => {
    const { service, repo } = setup()

    await expect(service.page({ page: 1, pageSize: 20 })).rejects.toBeInstanceOf(BadRequestException)
    expect(repo.createQueryBuilder).not.toHaveBeenCalled()
  })
})
