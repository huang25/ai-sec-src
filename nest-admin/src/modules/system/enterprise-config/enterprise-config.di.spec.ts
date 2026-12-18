import type { Provider } from '@nestjs/common'

import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'

import { MinioService } from '~/modules/netdisk/storage/minio.service'

import { EnterpriseConfigSchemeEntity } from './enterprise-config-scheme.entity'
import { EnterpriseConfigService } from './enterprise-config.service'

/**
 * 回归：EnterpriseConfigService 的构造依赖必须都能被 Nest 容器解析。
 * 2026-11-30 线上事故：某个依赖的 token 写错（写成裸字符串），单元测试直接 new 实例所以全绿，
 * 但应用启动时容器解析不到 provider，服务进入 Restarting 循环。
 * 这里用测试容器复现模块上下文：依赖缺失或 token 写错都会在编译测试模块时失败。
 */
const schemeRepositoryProvider: Provider = {
  provide: getRepositoryToken(EnterpriseConfigSchemeEntity),
  useValue: { findOne: async () => null },
}

const baseProviders: Provider[] = [
  EnterpriseConfigService,
  schemeRepositoryProvider,
  { provide: MinioService, useValue: {} },
  { provide: ConfigService, useValue: {} },
]

describe('enterpriseConfigService 依赖注入', () => {
  it('构造依赖齐全时可从容器解析', async () => {
    const moduleRef = await Test.createTestingModule({ providers: baseProviders }).compile()

    expect(moduleRef.get(EnterpriseConfigService)).toBeInstanceOf(EnterpriseConfigService)
  })

  it('缺少 MinioService 时解析失败（守住构造依赖不许漏）', async () => {
    await expect(
      Test.createTestingModule({
        providers: [
          EnterpriseConfigService,
          schemeRepositoryProvider,
          { provide: ConfigService, useValue: {} },
        ],
      }).compile(),
    ).rejects.toThrow(/can't resolve dependencies/)
  })

  it('缺少 ConfigService 时解析失败（守住构造依赖不许漏）', async () => {
    await expect(
      Test.createTestingModule({
        providers: [
          EnterpriseConfigService,
          schemeRepositoryProvider,
          { provide: MinioService, useValue: {} },
        ],
      }).compile(),
    ).rejects.toThrow(/can't resolve dependencies/)
  })
})
