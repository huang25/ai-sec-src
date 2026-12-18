import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import * as XLSX from 'xlsx'
import { BatchRowsDto, UpdateColumnsBatchDto } from '../dto/business-reference-data.dto'
import { ReferenceImportService } from './import.service'

describe('真实测试发现问题的回归', () => {
  it.each([true, false])('初次预览返回同文件提示 %s，仅查询未删除源且不上传', async (duplicateFile) => {
    const existsBy = jest.fn(async () => duplicateFile)
    const minio: any = { put: jest.fn() }
    const service = new ReferenceImportService({ existsBy } as any, {} as any, {} as any, {} as any, {} as any, {} as any, minio, {} as any)
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['名称'], ['甲']]), 'S')
    const result: any = await service.importNew({}, { buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), fileName: 'a.xlsx', mimetype: '', dryRun: true, operatorId: 1 })
    expect(result).toMatchObject({ valid: true, duplicateFile, rowCount: 1 })
    expect(existsBy).toHaveBeenCalledWith({ checksum: result.checksum, deleted: false })
    expect(minio.put).not.toHaveBeenCalled()
  })

  it.each([
    [BatchRowsDto, { ids: ['invalid'], action: 'delete' }],
    [UpdateColumnsBatchDto, { changes: [{ columnId: 'invalid', active: false }] }],
    [BatchRowsDto, { ids: ['9223372036854775808'], action: 'delete' }],
    [BatchRowsDto, { ids: ['00000000-0000-4000-8000-000000000001'], action: 'delete' }],
    [UpdateColumnsBatchDto, { changes: [{ columnId: '0', active: false }] }],
  ])('非法行列编号由 DTO 拒绝：%p', async (dto: any, input) => {
    expect(await validate(plainToInstance(dto, input))).not.toHaveLength(0)
  })

  it('保留超过 JavaScript 安全整数范围的合法编号', async () => {
    const ids = ['1', '9223372036854775807']
    expect(await validate(plainToInstance(BatchRowsDto, { ids, action: 'delete' }))).toHaveLength(0)
  })
})
