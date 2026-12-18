import { plainToInstance } from 'class-transformer'
import { getMetadataStorage, validateSync } from 'class-validator'

import { CreateEnterpriseConfigSchemeDto, UpdateEnterpriseConfigSchemeDto } from './enterprise-config-scheme.dto'

describe('方案名称唯一性装饰器', () => {
  function hasUniqueConstraint(target: new () => object) {
    return getMetadataStorage()
      .getTargetValidationMetadatas(target, '', false, false)
      .some(m => m.propertyName === 'name' && m.type === 'customValidation' && m.constraintCls?.name === 'UniqueConstraint')
  }

  it('create 与 update 的 name 均注册了唯一性校验', () => {
    expect(hasUniqueConstraint(CreateEnterpriseConfigSchemeDto)).toBe(true)
    expect(hasUniqueConstraint(UpdateEnterpriseConfigSchemeDto)).toBe(true)
  })
})

describe('updateEnterpriseConfigSchemeDto 校验', () => {
  function validate(payload: Record<string, unknown>) {
    return validateSync(plainToInstance(UpdateEnterpriseConfigSchemeDto, payload))
  }

  it('空对象通过校验，支持不更新任何字段', () => {
    expect(validate({})).toHaveLength(0)
  })

  it('仅传 name 或仅传完整 config 均通过校验', () => {
    expect(validate({ name: '方案 A' })).toHaveLength(0)
    expect(validate({ config: {
      platformLogoFull: '/logo-full.png',
      logoSingle: '/logo-single.png',
      name: '品牌 A',
      slogan: '标语',
    } })).toHaveLength(0)
  })

  it('config 缺少必填字段时校验失败，登录页背景图可省略', () => {
    const [configError] = validate({ config: { name: '品牌 A' } })
    const childProperties = configError?.children?.map(e => e.property) ?? []
    expect(childProperties).toEqual(expect.arrayContaining(['platformLogoFull', 'logoSingle', 'slogan']))
    expect(childProperties).not.toContain('loginBackground')
  })

  it('传入 name 时仍执行非空与长度校验', () => {
    expect(validate({ name: '' }).some(e => e.property === 'name')).toBe(true)
    expect(validate({ name: 'x'.repeat(51) }).some(e => e.property === 'name')).toBe(true)
  })
})
