import { unzipSync, zipSync } from 'fflate'
import * as XLSX from 'xlsx'

import { MAX_CELL_LENGTH, MAX_COLUMNS, MAX_FILE_BYTES, MAX_HEADER_LENGTH, MAX_ROWS } from '../business-reference-data.constant'
import { csvCell, MAINTENANCE_CSV_MARKER } from './export'
import { formatCell, normalizeKey, normalizeLabel, parseWorkbook, toHalfWidth } from './workbook'

function buildXlsx(matrix: unknown[][], sheetName = 'Sheet1'): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(matrix)
  const book = { SheetNames: [sheetName], Sheets: { [sheetName]: sheet } }
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

/**
 * 造一个 dimension 声明范围虚大的工作簿：模拟 Excel 整行复制/套格式后
 * 「有格式无内容」的空单元格把 dimension 撑到 XFA 这类极限列的坏文件。
 */
function buildXlsxWithDeclaredRange(matrix: unknown[][], ref: string): Buffer {
  const files: Record<string, Uint8Array> = unzipSync(new Uint8Array(buildXlsx(matrix)))
  const encoder = new TextEncoder()
  for (const name of Object.keys(files)) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      continue
    const xml = Buffer.from(files[name]).toString('utf8').replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="${ref}"/>`)
    files[name] = encoder.encode(xml)
  }
  return Buffer.from(zipSync(files))
}

describe('workbook 解析', () => {
  it.each(['a.exe', 'a.xlsx.exe', 'a', 'a.json'])('拒绝不支持的扩展名 %s', (name) => {
    expect(() => parseWorkbook(buildXlsx([['名称'], ['测试']]), name)).toThrow('仅支持')
  })

  it('允许大小写不同的受支持扩展名', () => {
    expect(parseWorkbook(buildXlsx([['名称'], ['测试']]), '台账.XLSX').rows).toEqual([['测试']])
  })

  it.each(['工作簿.xlsx', '工作簿.xls'])('拒绝把纯文本作为 %s 解析', (name) => {
    expect(() => parseWorkbook(Buffer.from('名称\n普通文本\n'), name)).toThrow('实际内容')
  })

  it('拒绝不含工作簿的 ZIP 和误标成 CSV 的 XLSX', () => {
    const archive = Buffer.from(zipSync({ 'note.txt': Buffer.from('普通文件') }))
    expect(() => parseWorkbook(archive, 'a.xlsx')).toThrow('实际内容不是 XLSX')
    expect(() => parseWorkbook(buildXlsx([['名称'], ['数据']]), 'a.csv')).toThrow('文件解析失败')
  })

  it.each(['biff8', 'biff5', 'biff2'] as const)('读取有效的 XLS %s', (bookType) => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Code'], ['001']]))
    const file = XLSX.write(book, { type: 'buffer', bookType })
    expect(parseWorkbook(file, 'a.xls').rows).toEqual([['001']])
  })

  it('按文本解析 CSV，兼容 UTF-16 BOM 和非逗号分隔', () => {
    const content = Buffer.from('\uFEFF<编号>;名称\n001;示例', 'utf16le')
    const sheet = parseWorkbook(content, 'a.csv')
    expect(sheet.columns.map(column => column.label)).toEqual(['<编号>', '名称'])
    expect(sheet.rows).toEqual([['001', '示例']])
  })
  it('首行表头、空行跳过、单元格保留空串', () => {
    const buffer = buildXlsx([
      ['药品编码', '药品名称'],
      ['YP-01', '示例药'],
      ['', ''],
      ['YP-02', ''],
    ])
    const parsed = parseWorkbook(buffer, 'a.xlsx')
    expect(parsed.columns.map(column => column.label)).toEqual(['药品编码', '药品名称'])
    expect(parsed.rows).toEqual([['YP-01', '示例药'], ['YP-02', '']])
  })

  it('文本格式的编码保留前导零', () => {
    const buffer = buildXlsx([['编码'], ['00123']])
    expect(parseWorkbook(buffer, 'a.xlsx').rows[0][0]).toBe('00123')
  })

  it('表头超过 120 字时截断入库并告警，不阻断导入', () => {
    const longHeader = `测试类型可取值${'枚举值,'.repeat(30)}`
    expect(longHeader.length).toBeGreaterThan(MAX_HEADER_LENGTH)
    const parsed = parseWorkbook(buildXlsx([[longHeader, '名称'], ['功能测试', '示例']]), 'a.xlsx')
    expect(parsed.errors).toHaveLength(0)
    expect(parsed.columns[0].label).toBe(longHeader.slice(0, MAX_HEADER_LENGTH))
    expect(parsed.columns[0].label).toHaveLength(MAX_HEADER_LENGTH)
    expect(parsed.warnings[0]).toContain('已截断')
    expect(parsed.rows).toEqual([['功能测试', '示例']])
  })

  it('重复表头自动追加 (2)，空表头补「列N」', () => {
    const buffer = buildXlsx([['规格', '规格', ''], ['1', '2', '3']])
    const labels = parseWorkbook(buffer, 'a.xlsx').columns.map(column => column.label)
    expect(labels).toEqual(['规格', '规格(2)', '列3'])
  })

  it('全角表头与空白归一化后仍能稳定匹配', () => {
    expect(normalizeLabel('  批准文号\u3000')).toBe('批准文号')
    expect(toHalfWidth('Ｈ０００１')).toBe('H0001')
    expect(normalizeKey(' 国药准字 Ｈ0001 ')).toBe('国药准字H0001')
  })

  it('超长单元格保留原值并返回阻止导入的明细', () => {
    const buffer = buildXlsx([['备注'], ['长'.repeat(MAX_CELL_LENGTH + 10)]])
    const parsed = parseWorkbook(buffer, 'a.xlsx')
    expect(parsed.rows[0][0]).toHaveLength(MAX_CELL_LENGTH + 10)
    expect(parsed.errors[0]).toMatchObject({ row: 2, column: '备注' })
  })

  it('单文件上限为 20MB，超限拒绝', () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024)
    expect(() => parseWorkbook(Buffer.alloc(MAX_FILE_BYTES + 1), 'a.xlsx')).toThrow('20 MB')
  })

  it('dimension 声明到极限列但实际只有前几列有值时，按实际范围导入', () => {
    const buffer = buildXlsxWithDeclaredRange(
      [['编码', '名称'], ['YP-01', '示例药'], ['YP-02', '']],
      'A1:XFA3',
    )
    const parsed = parseWorkbook(buffer, 'a.xlsx')
    expect(parsed.columns.map(column => column.label)).toEqual(['编码', '名称'])
    expect(parsed.rows).toEqual([['YP-01', '示例药'], ['YP-02', '']])
    expect(parsed.warnings[0]).toContain('已按实际范围导入')
  })

  it('dimension 声明到第 5 万行但实际不足时，不按声明范围拒绝', () => {
    const buffer = buildXlsxWithDeclaredRange([['编码'], ['YP-01']], 'A1:B50002')
    const parsed = parseWorkbook(buffer, 'a.xlsx')
    expect(parsed.rows).toEqual([['YP-01']])
    expect(parsed.warnings).toHaveLength(1)
  })

  it('文件真的超过列数上限时仍拒绝', () => {
    expect(MAX_COLUMNS).toBe(200)
    const header = Array.from({ length: MAX_COLUMNS + 1 }, (_, index) => `列${index + 1}`)
    const buffer = buildXlsx([header, header.map(() => 'x')])
    expect(() => parseWorkbook(buffer, 'a.xlsx')).toThrow('200')
  })

  it('数据行数上限为 50000，超出拒绝', () => {
    expect(MAX_ROWS).toBe(50000)
    const matrix = Array.from({ length: MAX_ROWS + 2 }, (_, index) => [index === 0 ? '编码' : `YP-${index}`])
    expect(() => parseWorkbook(buildXlsx(matrix), 'a.xlsx')).toThrow('50000')
  }, 60000)

  it('空文件与仅表头文件分别拒绝/允许', () => {
    expect(() => parseWorkbook(Buffer.alloc(0), 'a.xlsx')).toThrow()
    const onlyHeader = buildXlsx([['编码', '名称']])
    const parsed = parseWorkbook(onlyHeader, 'a.xlsx')
    expect(parsed.rows).toHaveLength(0)
  })

  it('日期单元格格式化为本地日期字符串', () => {
    expect(formatCell(new Date(2026, 10, 16))).toBe('2026-11-16')
    expect(formatCell(12345)).toBe('12345')
    expect(formatCell(true)).toBe('true')
    expect(formatCell(null)).toBe('')
  })
})

it('表头后缀和归一化碰撞仍生成唯一键', () => {
  const parsed = parseWorkbook(buildXlsx([['A', 'A', 'A(2)', 'a', ' A '], ['1', '2', '3', '4', '5']]), 'a.xlsx')
  expect(new Set(parsed.columns.map(c => c.labelKey)).size).toBe(5)
})

it('多工作表按选择解析，空首表保留工作表清单', () => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), '空表')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['编码'], ['a'], [], ['b']]), '数据')
  const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })
  expect(parseWorkbook(buffer, 'a.xlsx').errors).toHaveLength(1)
  const selected = parseWorkbook(buffer, 'a.xlsx', '数据')
  expect(selected.sheetNames).toEqual(['空表', '数据'])
  expect(selected.rowNumbers).toEqual([2, 4])
  expect(selected.rows).toEqual([['a'], ['b']])
  expect(() => parseWorkbook(buffer, 'a.xlsx', '不存在')).toThrow('不存在')
})

it.each(['', '\uFEFF'])('uTF-8 CSV 保留中文与编码', (bom) => {
  const sheet = parseWorkbook(Buffer.from(`${bom}名称,编码\n药品,00123`), '表.csv')
  expect(sheet.columns[0].label).toBe('名称')
  expect(sheet.rows).toEqual([['药品', '00123']])
})

it('维护 CSV 安全转义后可还原原始值', () => {
  const values = ['-12', '+001', '\'原有', '=code']
  const body = values.map(value => csvCell(value, true)).join('\r\n')
  const csv = `\uFEFF${MAINTENANCE_CSV_MARKER}\r\n名称\r\n${body}`
  expect(parseWorkbook(Buffer.from(csv), '维护.csv').rows.flat()).toEqual(values)
})
