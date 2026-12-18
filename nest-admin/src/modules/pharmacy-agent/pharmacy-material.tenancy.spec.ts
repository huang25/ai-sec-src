import { Readable } from 'node:stream'

import { NotFoundException } from '@nestjs/common'

import { PharmacyMaterialService } from './pharmacy-material.service'

const DRUG = {
  id: 'drug-1',
  tenantId: 'user:27',
  name: '盐酸苯海拉明片',
  deletedAt: null,
  createdAt: new Date('2026-12-01T00:41:02Z'),
}

function setup(drug: typeof DRUG | null = DRUG) {
  const savedRows: any[] = []
  const materials = {
    count: jest.fn(async () => 0),
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => null),
    create: jest.fn((row: any) => row),
    save: jest.fn(async (row: any) => {
      savedRows.push(row)
      return { ...row, id: 1 }
    }),
    update: jest.fn(async () => ({ affected: 0 })),
  }
  const minio = {
    put: jest.fn(async () => undefined),
    tryStat: jest.fn(async () => ({ size: 12 })),
    getObject: jest.fn(async () => Readable.from(['%PDF-1.7\n'])),
    remove: jest.fn(async () => undefined),
  }
  const operationLog = { create: jest.fn(async () => ({})) }
  const service = new PharmacyMaterialService(
    { findOne: jest.fn(async () => drug) } as any,
    materials as any,
    minio as any,
    operationLog as any,
  )
  return { service, materials, minio, operationLog, savedRows }
}

async function* onePdfPart(name = '检验报告.pdf') {
  yield {
    type: 'file',
    filename: name,
    toBuffer: async () => Buffer.from('%PDF-1.7\n内容', 'utf8'),
    file: { truncated: false },
  } as any
}

describe('资料归属以药品为准，不按登录人租户', () => {
  it('列表查询使用药品的 tenantId（同一药品对不同账号一致）', async () => {
    const { service, materials } = setup()

    await service.list('drug-1', { keyword: '', category: 'all', page: 1, pageSize: 10 })

    expect(materials.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ tenantId: 'user:27', drugId: 'drug-1' }),
    })
  })

  it('上传写入的 tenantId 与对象 key 前缀都取自药品归属', async () => {
    const { service, materials, minio, savedRows } = setup()

    const result = await service.upload('drug-1', onePdfPart() as any, 31)

    expect(result.added).toBe(1)
    expect(savedRows[0]).toMatchObject({ tenantId: 'user:27', drugId: 'drug-1', uploadedBy: 31 })
    expect(materials.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ tenantId: 'user:27' }),
    })
    expect(minio.put).toHaveBeenCalledWith(
      expect.stringMatching(/^netdisk\/pharmacy\/materials\/user_27\/drug-1\//),
      expect.any(Buffer),
      expect.any(Number),
      expect.objectContaining({ userMetadata: expect.objectContaining({ 'drug-id': 'drug-1' }) }),
    )
  })

  it('药品不存在时按 404 处理，不再创建快照行', async () => {
    const { service, materials } = setup(null)

    const listing = service.list('drug-1', { keyword: '', category: 'all', page: 1, pageSize: 10 })
    await expect(listing).rejects.toBeInstanceOf(NotFoundException)
    expect(materials.save).not.toHaveBeenCalled()
  })

  it('资料不属于路径上的药品时拒绝访问', async () => {
    const { service, materials } = setup()

    const removal = service.remove('drug-1', 9, 31)
    await expect(removal).rejects.toBeInstanceOf(NotFoundException)
    expect(materials.update).not.toHaveBeenCalled()
  })
})
