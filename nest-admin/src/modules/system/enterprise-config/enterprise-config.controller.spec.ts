import { EnterpriseConfigController, permissions } from './enterprise-config.controller'

describe('enterpriseConfigController permissions', () => {
  it('管理端读与更新使用独立权限点，方案接口齐全', () => {
    expect(permissions.READ).toBe('system:enterprise-config:read')
    expect(permissions.UPDATE).toBe('system:enterprise-config:update')

    const ownKeys = Object.getOwnPropertyNames(EnterpriseConfigController.prototype)
    expect(ownKeys).toEqual(expect.arrayContaining([
      'getConfig',
      'getPublicConfig',
      'uploadBrandAsset',
      'listSchemes',
      'createScheme',
      'updateScheme',
      'deleteScheme',
      'applyScheme',
    ]))
  })
})
