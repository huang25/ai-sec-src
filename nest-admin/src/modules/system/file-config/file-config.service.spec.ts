import { BadRequestException } from '@nestjs/common'

import { FileConfigEntity } from './file-config.entity'
import { FileConfigService } from './file-config.service'

function createRepo(row: Partial<FileConfigEntity> | null) {
  const findOne = jest.fn()
  if (row)
    findOne.mockResolvedValue(row)
  else
    // 首次读取无行 → 服务插入默认行 → 第二次读取拿到新行
    findOne.mockResolvedValueOnce(null).mockResolvedValue({ id: 1 })

  return {
    findOne,
    insert: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue(undefined),
  }
}

const minioConfig = {
  bucket: 'ai-sec',
  publicDomain: '',
  maxFileSize: 100 * 1024 * 1024,
  presignExpire: 300,
} as any

function createService(row: Partial<FileConfigEntity> | null) {
  const repo = createRepo(row)
  const service = new FileConfigService(repo as any, minioConfig)
  return { service, repo }
}

describe('file config service', () => {
  it('无配置行时按 env 生成默认值，保证存量部署兼容', async () => {
    const { service } = createService(null)
    const config = await service.get()

    expect(config.pathPrefix).toBe('/files')
    expect(config.storageRoot).toBe('ai-sec')
    expect(config.publicBaseUrl).toBeNull()
    expect(config.cdnBaseUrl).toBeNull()
  })

  it('publicBaseUrl 未配置时回退 MINIO_PUBLIC_DOMAIN', () => {
    const service = new FileConfigService(
      createRepo(null) as any,
      { ...minioConfig, publicDomain: 'http://files.example.com' } as any,
    )
    expect(service.getSync().publicBaseUrl).toBe('http://files.example.com')
  })

  it('更新后归一化地址配置并立即刷新缓存', async () => {
    const { service, repo } = createService({ id: 1 } as FileConfigEntity)

    const updated = await service.update({
      pathPrefix: 'files/',
      accessDomain: 'files.example.com',
      accessPort: 9000,
      storageRoot: '/ai-sec/',
      cdnBaseUrl: 'https://cdn.example.com/files/ai-sec',
    })

    expect(updated.pathPrefix).toBe('/files')
    expect(updated.storageRoot).toBe('ai-sec')
    expect(updated.cdnBaseUrl).toBe('https://cdn.example.com/files/ai-sec')
    expect(service.getSync().accessDomain).toBe('files.example.com')
    expect(service.getSync().accessPort).toBe(9000)
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({
      pathPrefix: '/files',
      storageRoot: 'ai-sec',
      accessDomain: 'files.example.com',
      accessPort: 9000,
    }))
  })

  it('拒绝带路径的访问域名与非法基础 URL', async () => {
    const { service } = createService({ id: 1 } as FileConfigEntity)

    await expect(service.update({ accessDomain: 'http://files.example.com/prefix' }))
      .rejects
      .toBeInstanceOf(BadRequestException)
    await expect(service.update({ publicBaseUrl: 'ftp://files.example.com' }))
      .rejects
      .toBeInstanceOf(BadRequestException)
  })
})
