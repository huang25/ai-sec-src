import { PayloadTooLargeException } from '@nestjs/common'

import { assertImportTotal, DrugController, importFilesLimitMessage, MAX_IMPORT_FILES, MAX_IMPORT_TOTAL_BYTES } from './drug.controller'

// 与 drug.service.spec.ts 一致：pdf-render 依赖原生模块，单测里不需要真实实现
jest.mock('./pdf-render.service', () => ({ PdfRenderService: class {} }))

describe('导入请求总量上限', () => {
  it('刚好等于上限时放行', () => {
    expect(() => assertImportTotal(MAX_IMPORT_TOTAL_BYTES)).not.toThrow()
  })

  it('超过上限抛 413，提示分批导入', () => {
    expect(() => assertImportTotal(MAX_IMPORT_TOTAL_BYTES + 1)).toThrow(PayloadTooLargeException)
    expect(() => assertImportTotal(MAX_IMPORT_TOTAL_BYTES + 1)).toThrow('请分批导入')
  })

  it('上限可按参数覆盖，提示里的数值跟着上限走', () => {
    const limit = 2 * 1024 * 1024
    expect(() => assertImportTotal(limit, limit)).not.toThrow()
    expect(() => assertImportTotal(limit + 1, limit)).toThrow('2 MB')
  })
})

describe('导入文件数上限', () => {
  // 回归：只传 fileSize 时 @fastify/multipart 会沿用全局 files: 5，第 6 个文件起报 reach files limit
  it('调用 req.files 时显式传文件数上限', async () => {
    let passed: { limits?: { files?: number, fileSize?: number } } | undefined
    const req = {
      isMultipart: () => true,
      files: async (options: typeof passed) => {
        passed = options
        return (async function* () {})()
      },
    }
    const controller = new DrugController({} as never, {} as never)
    await expect(controller.importPdf(req as never, {} as never, 1, ['admin'])).rejects.toThrow('缺少 PDF 文件')
    expect(passed?.limits?.files).toBe(MAX_IMPORT_FILES)
  })

  it('超限错误换成中文提示，其它错误不接管', () => {
    expect(importFilesLimitMessage(Object.assign(new Error('reach files limit'), { code: 'FST_FILES_LIMIT' })))
      .toBe(`单次最多导入 ${MAX_IMPORT_FILES} 个 PDF 文件，请分批导入`)
    expect(importFilesLimitMessage(Object.assign(new Error('reach parts limit'), { code: 'FST_PARTS_LIMIT' }))).toBeUndefined()
    expect(importFilesLimitMessage(new Error('boom'))).toBeUndefined()
  })

  it('超限时接口抛 413 且不回显库的英文文案', async () => {
    const error = Object.assign(new Error('reach files limit'), { code: 'FST_FILES_LIMIT' })
    const req = {
      isMultipart: () => true,
      files: async () => (async function* () { throw error })(),
    }
    const controller = new DrugController({} as never, {} as never)
    const call = controller.importPdf(req as never, {} as never, 1, ['admin'])
    await expect(call).rejects.toThrow(PayloadTooLargeException)
    await expect(call).rejects.toThrow(`单次最多导入 ${MAX_IMPORT_FILES} 个`)
  })
})
