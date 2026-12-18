import { describe, expect, it } from '@jest/globals'

import {
  isMaterialCategory,
  MATERIAL_EXTENSIONS,
  materialMimeOf,
  sniffMaterialContent,
} from './pharmacy-material.constants'

const pdf = Buffer.from('%PDF-1.7\n')
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0])
const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A])
const ooxml = Buffer.from([0x50, 0x4B, 0x03, 0x04])
const ole = Buffer.from([0xD0, 0xCF, 0x11, 0xE0])

describe('sniffMaterialContent', () => {
  it('按文件头识别允许的格式', () => {
    expect(sniffMaterialContent(pdf, '.pdf')).toBe(true)
    expect(sniffMaterialContent(jpeg, '.jpg')).toBe(true)
    expect(sniffMaterialContent(jpeg, '.jpeg')).toBe(true)
    expect(sniffMaterialContent(png, '.png')).toBe(true)
    expect(sniffMaterialContent(ooxml, '.docx')).toBe(true)
    expect(sniffMaterialContent(ooxml, '.xlsx')).toBe(true)
    expect(sniffMaterialContent(ole, '.doc')).toBe(true)
    expect(sniffMaterialContent(ole, '.xls')).toBe(true)
  })

  it('拒绝内容与扩展名不符或过短的文件', () => {
    expect(sniffMaterialContent(jpeg, '.pdf')).toBe(false)
    expect(sniffMaterialContent(pdf, '.png')).toBe(false)
    expect(sniffMaterialContent(Buffer.from('PK'), '.docx')).toBe(false)
    expect(sniffMaterialContent(Buffer.alloc(0), '.pdf')).toBe(false)
    expect(sniffMaterialContent(pdf, '.exe')).toBe(false)
  })
})

describe('资料常量与 MIME', () => {
  it('扩展名清单覆盖需求规定格式', () => {
    expect([...MATERIAL_EXTENSIONS].sort()).toEqual(
      ['.doc', '.docx', '.jpeg', '.jpg', '.pdf', '.png', '.xls', '.xlsx'].sort(),
    )
  })

  it('MIME 映射未知扩展名时回退为二进制流', () => {
    expect(materialMimeOf('.pdf')).toBe('application/pdf')
    expect(materialMimeOf('.xlsx')).toContain('spreadsheetml')
    expect(materialMimeOf('.exe')).toBe('application/octet-stream')
  })

  it('分类只接受固定值', () => {
    expect(isMaterialCategory('企业资质')).toBe(true)
    expect(isMaterialCategory('未分类')).toBe(false)
  })
})
