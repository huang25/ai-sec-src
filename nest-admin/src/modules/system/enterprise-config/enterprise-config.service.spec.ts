import { ForbiddenException, NotFoundException } from '@nestjs/common'

import { EnterpriseConfigService } from './enterprise-config.service'

function makeRow(overrides: Record<string, any> = {}) {
  return {
    id: 1,
    name: '默认方案',
    configJson: JSON.stringify({
      platformLogoFull: '/enterprise-logo-full.png',
      logoSingle: '/enterprise-logo-single.png',
      name: '企业 AI 安全管理平台',
      slogan: '让 AI 连接有序，让安全管理有度',
      loginBackground: '',
    }),
    isActive: true,
    isBuiltin: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
}

function setup(rows: any[] = []) {
  const txRepo = {
    update: jest.fn(async () => undefined),
  }
  const manager = {
    getRepository: jest.fn(() => txRepo),
    transaction: jest.fn(async (fn: any) => fn(manager)),
  }
  const repo: any = {
    findOne: jest.fn(async () => rows[0] ?? null),
    find: jest.fn(async () => rows),
    create: jest.fn((v: any) => v),
    save: jest.fn(async (v: any) => v),
    update: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
    manager,
  }
  const minio: any = {
    getDownloadUrl: jest.fn(async (key: string) => `https://cdn.example.com/files/ai-sec/${key}?X-Amz-Signature=stub`),
    put: jest.fn(async () => undefined),
  }
  const configService: any = { get: jest.fn((key: string, fallback?: string) => key === 'minio.bucket' ? 'ai-sec' : fallback) }
  return { service: new EnterpriseConfigService(repo, minio, configService), repo, txRepo, minio }
}

describe('enterpriseConfigService', () => {
  describe('getConfig', () => {
    it('读取激活方案的 JSON 配置', async () => {
      const { service } = setup([makeRow()])

      expect(await service.getConfig()).toEqual({
        platformLogoFull: '/enterprise-logo-full.png',
        logoSingle: '/enterprise-logo-single.png',
        name: '企业 AI 安全管理平台',
        slogan: '让 AI 连接有序，让安全管理有度',
        loginBackground: '',
      })
    })

    it('无激活方案时返回空配置兜底', async () => {
      const { service } = setup([])

      expect(await service.getConfig()).toEqual({
        platformLogoFull: '',
        logoSingle: '',
        name: '',
        slogan: '',
        loginBackground: '',
      })
    })

    it('configJson 非法时返回空配置兜底', async () => {
      const { service } = setup([makeRow({ configJson: '{broken' })])

      expect(await service.getConfig()).toEqual({
        platformLogoFull: '',
        logoSingle: '',
        name: '',
        slogan: '',
        loginBackground: '',
      })
    })

    it('brand/ objectKey 签发为完整 URL', async () => {
      const row = makeRow({
        configJson: JSON.stringify({
          platformLogoFull: 'brand/2026-11-30/logo-full.png',
          logoSingle: '/upload/legacy/logo.png',
          name: '企业 AI 安全管理平台',
          slogan: '',
          loginBackground: '',
        }),
      })
      const { service, minio } = setup([row])

      const config = await service.getConfig()

      expect(minio.getDownloadUrl).toHaveBeenCalledWith('brand/2026-11-30/logo-full.png')
      expect(config.platformLogoFull).toContain('brand/2026-11-30/logo-full.png')
      expect(config.logoSingle).toBe('/upload/legacy/logo.png')
    })

    it('签发失败时保留 objectKey 不抛错', async () => {
      const row = makeRow({
        configJson: JSON.stringify({ ...JSON.parse(makeRow().configJson), platformLogoFull: 'brand/2026-11-30/logo.png' }),
      })
      const { service, minio } = setup([row])
      minio.getDownloadUrl.mockRejectedValueOnce(new Error('minio down'))

      expect((await service.getConfig()).platformLogoFull).toBe('brand/2026-11-30/logo.png')
    })
  })

  describe('方案 CRUD', () => {
    it('listSchemes 返回 isBuiltin 标记', async () => {
      const { service } = setup([makeRow({ isBuiltin: true })])

      const list = await service.listSchemes()

      expect(list[0].isBuiltin).toBe(true)
    })

    it('updateScheme 内置方案抛 403', async () => {
      const { service } = setup([makeRow({ isBuiltin: true })])

      await expect(service.updateScheme(1, { name: 'X' })).rejects.toThrow(ForbiddenException)
    })

    it('deleteScheme 内置方案抛 403', async () => {
      const { service } = setup([makeRow({ isBuiltin: true })])

      await expect(service.deleteScheme(1)).rejects.toThrow(ForbiddenException)
    })

    it('listSchemes 解析 JSON 为 config', async () => {
      const { service } = setup([makeRow()])

      const list = await service.listSchemes()

      expect(list).toHaveLength(1)
      expect(list[0].config.name).toBe('企业 AI 安全管理平台')
      expect(list[0].isActive).toBe(true)
    })

    it('listSchemes 遇到非法 configJson 不抛错', async () => {
      const { service } = setup([makeRow({ configJson: 'not-json' })])

      const list = await service.listSchemes()

      expect(list[0].config.name).toBe('')
    })

    it('createScheme 规整缺失字段并默认非激活', async () => {
      const { service, repo } = setup()
      repo.findOne.mockResolvedValue(null)
      repo.save.mockImplementation(async (v: any) => ({ id: 2, ...v }))

      await service.createScheme({ name: '方案 B', config: { name: 'B' } } as any)

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({
        name: '方案 B',
        isActive: false,
      }))
      expect(JSON.parse(repo.create.mock.calls[0][0].configJson)).toEqual({
        platformLogoFull: '',
        logoSingle: '',
        name: 'B',
        slogan: '',
        loginBackground: '',
      })
    })

    it('updateScheme 只传 name 时保留原 configJson', async () => {
      const row = makeRow()
      const originalConfigJson = row.configJson
      const { service, repo } = setup([row])

      const vo = await service.updateScheme(1, { name: '新方案名' })

      expect(vo.name).toBe('新方案名')
      expect(row.configJson).toBe(originalConfigJson)
      expect(repo.save).toHaveBeenCalledWith(row)
    })

    it('updateScheme 只传 config 时保留原 name 并规整配置', async () => {
      const row = makeRow()
      const { service } = setup([row])

      const vo = await service.updateScheme(1, { config: { name: '新品牌' } })

      expect(vo.name).toBe('默认方案')
      expect(row.name).toBe('默认方案')
      expect(vo.config).toEqual({
        platformLogoFull: '',
        logoSingle: '',
        name: '新品牌',
        slogan: '',
        loginBackground: '',
      })
    })

    it('保存时把完整签名 URL 归一化回 objectKey', async () => {
      const row = makeRow()
      const { service } = setup([row])

      await service.updateScheme(1, {
        config: {
          ...JSON.parse(makeRow().configJson),
          platformLogoFull: 'https://cdn.example.com/files/ai-sec/brand/2026-11-30/new.png?X-Amz-Signature=stub',
        },
      })

      expect(JSON.parse(row.configJson).platformLogoFull).toBe('brand/2026-11-30/new.png')
    })

    it('updateScheme 不存在的方案抛 404', async () => {
      const { service } = setup([])

      await expect(service.updateScheme(999, { name: 'X' })).rejects.toThrow(NotFoundException)
    })

    it('deleteScheme 删除激活方案后自动激活剩余最早一套', async () => {
      const { service, repo } = setup([makeRow()])
      repo.findOne.mockResolvedValueOnce(makeRow())
      repo.findOne.mockResolvedValueOnce(makeRow({ id: 5, isActive: false }))

      await service.deleteScheme(1)

      expect(repo.delete).toHaveBeenCalledWith(1)
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 5, isActive: true }))
    })
  })

  describe('applyScheme', () => {
    it('事务内先全部取消激活，再激活目标方案', async () => {
      const { service, repo, txRepo } = setup([makeRow()])

      await service.applyScheme(1)

      expect(repo.manager.transaction).toHaveBeenCalled()
      expect(txRepo.update).toHaveBeenNthCalledWith(1, { isActive: true }, { isActive: false })
      expect(txRepo.update).toHaveBeenNthCalledWith(2, 1, { isActive: true })
    })

    it('不存在的方案抛 404 且不执行事务', async () => {
      const { service, repo } = setup([])

      await expect(service.applyScheme(999)).rejects.toThrow(NotFoundException)
      expect(repo.manager.transaction).not.toHaveBeenCalled()
    })
  })
})
