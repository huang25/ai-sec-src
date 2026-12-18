import { describe, expect, it } from '@jest/globals'

import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import {
  ListPharmacyMaterialsDto,
  MaterialIdsDto,
  UpdatePharmacyMaterialDto,
} from './pharmacy-material.dto'

function validate<T extends object>(type: new () => T, plain: Record<string, unknown>) {
  return validateSync(plainToInstance(type, plain) as object)
}

describe('ListPharmacyMaterialsDto', () => {
  it('缺省值合法且默认 10 条/页', () => {
    const dto = plainToInstance(ListPharmacyMaterialsDto, {})
    expect(validate(ListPharmacyMaterialsDto, {})).toHaveLength(0)
    expect(dto.page).toBe(1)
    expect(dto.pageSize).toBe(10)
  })

  it('页码与每页条数有固定边界', () => {
    expect(validate(ListPharmacyMaterialsDto, { pageSize: '7' })[0]?.property).toBe('pageSize')
    expect(validate(ListPharmacyMaterialsDto, { page: '0' })[0]?.property).toBe('page')
    expect(validate(ListPharmacyMaterialsDto, { page: '10001' })[0]?.property).toBe('page')
    expect(validate(ListPharmacyMaterialsDto, { pageSize: '20', page: '2' })).toHaveLength(0)
  })

  it('分类只接受 all、uncategorized 与固定分类', () => {
    expect(validate(ListPharmacyMaterialsDto, { category: 'uncategorized' })).toHaveLength(0)
    expect(validate(ListPharmacyMaterialsDto, { category: '其他' })).toHaveLength(0)
    expect(validate(ListPharmacyMaterialsDto, { category: '随便' })[0]?.property).toBe('category')
  })

  it('上传时间只接受 YYYY-MM-DD', () => {
    expect(validate(ListPharmacyMaterialsDto, { startDate: '2026-11-01', endDate: '2026-11-30' })).toHaveLength(0)
    expect(validate(ListPharmacyMaterialsDto, { startDate: '2026-11-01 10:00:00' })[0]?.property).toBe('startDate')
    expect(validate(ListPharmacyMaterialsDto, { endDate: '2026/11/30' })[0]?.property).toBe('endDate')
  })
})

describe('MaterialIdsDto', () => {
  it('不允许空集合与超过 50 条', () => {
    expect(validate(MaterialIdsDto, { ids: [] })).not.toHaveLength(0)
    expect(validate(MaterialIdsDto, { ids: Array.from({ length: 51 }, (_, index) => index + 1) })).not.toHaveLength(0)
  })

  it('字符串 id 会转为数字并拒绝非正整数', () => {
    const dto = plainToInstance(MaterialIdsDto, { ids: ['1', '2'] })
    expect(validateSync(dto)).toHaveLength(0)
    expect(dto.ids).toEqual([1, 2])
    expect(validate(MaterialIdsDto, { ids: [0] })).not.toHaveLength(0)
  })
})

describe('UpdatePharmacyMaterialDto', () => {
  it('修改分类允许空字符串（未分类）', () => {
    expect(validate(UpdatePharmacyMaterialDto, { category: '' })).toHaveLength(0)
    expect(validate(UpdatePharmacyMaterialDto, { category: '检验报告' })).toHaveLength(0)
    expect(validate(UpdatePharmacyMaterialDto, { category: '自定义' })[0]?.property).toBe('category')
  })
})
