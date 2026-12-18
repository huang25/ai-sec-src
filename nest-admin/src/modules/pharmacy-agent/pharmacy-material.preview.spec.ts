import { Readable } from 'node:stream'

import { BadRequestException, NotFoundException } from '@nestjs/common'

import { PharmacyMaterialService } from './pharmacy-material.service'

function setup(extension = '.pdf', options: { materialFound?: boolean } = {}) {
  const material = {
    id: 7,
    extension,
    objectKey: 'netdisk/pharmacy/materials/t1/drug-1/abc.pdf',
    mimeType: 'application/pdf',
    name: '检验报告.pdf',
    drugId: 'drug-1',
  }
  const materials = {
    findOne: jest.fn(async () => (options.materialFound === false ? null : material)),
  }
  const minio = {
    tryStat: jest.fn(async () => ({ size: 128 })),
    getObject: jest.fn(async () => Readable.from(['%PDF-1.7\n'])),
    getDownloadUrl: jest.fn(async () => 'https://minio.invalid/presigned'),
  }
  const operationLog = { create: jest.fn(async () => ({})) }
  const service = new PharmacyMaterialService(
    {} as any,
    materials as any,
    minio as any,
    operationLog as any,
  )
  return { service, material, materials, minio, operationLog }
}

describe('pharmacyMaterialService.preview', () => {
  it('返回挂在药品下的同源预览地址，不再生成对象存储预签名地址', async () => {
    const { service, minio, materials } = setup()

    const result = await service.preview('drug-1', 7)

    expect(result).toMatchObject({
      id: 7,
      name: '检验报告.pdf',
      kind: 'pdf',
      url: '/api/pharmacy-agent/drugs/drug-1/materials/7/preview/file',
    })
    expect(materials.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 7, drugId: 'drug-1' }),
    }))
    expect(minio.getDownloadUrl).not.toHaveBeenCalled()
  })

  it('不可预览的 docx 格式直接拒绝', async () => {
    const { service } = setup('.docx')

    await expect(service.preview('drug-1', 7)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('资料不属于路径上的药品时按不存在处理', async () => {
    const { service } = setup('.pdf', { materialFound: false })

    await expect(service.preview('other-drug', 7)).rejects.toBeInstanceOf(NotFoundException)
  })
})

describe('pharmacyMaterialService.openPreviewFile', () => {
  it('文件本体失效时提示重新上传', async () => {
    const { service, minio } = setup()
    minio.tryStat.mockResolvedValueOnce(null)

    await expect(service.openPreviewFile('drug-1', 7, 1)).rejects.toBeInstanceOf(NotFoundException)
    expect(minio.getObject).not.toHaveBeenCalled()
  })

  it('流式返回原文件并记为预览审计（不是下载）', async () => {
    const { service, minio, operationLog, material } = setup()

    const file = await service.openPreviewFile('drug-1', 7, 1)

    expect(minio.getObject).toHaveBeenCalledWith(material.objectKey)
    expect(file.stream).toBeInstanceOf(Readable)
    expect(file.name).toBe(material.name)
    expect(file.mimeType).toBe('application/pdf')
    expect(file.size).toBe(128)
    expect(operationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'preview', summary: `预览资料：${material.name}` }),
    )
  })
})
