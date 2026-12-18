import { extname } from 'node:path'
import { BadRequestException } from '@nestjs/common'
import { unzipSync } from 'fflate'
import * as XLSX from 'xlsx'

import { MAX_CELL_LENGTH, MAX_COLUMNS, MAX_FILE_BYTES, MAX_HEADER_LENGTH, MAX_ROWS } from '../business-reference-data.constant'

import { MAINTENANCE_CSV_MARKER } from './export'

/** 解析出的列定义（表头） */
export interface ParsedColumn {
  label: string
  /** 归一化表头，用于跨版本稳定匹配 */
  labelKey: string
  ord: number
}

/** 解析结果：rows 与 columns 同序，单元格一律字符串 */
export interface ParsedSheet {
  sheetName: string
  sheetNames: string[]
  rowNumbers: number[]
  errors: Array<{ row: number, column?: string, reason: string }>
  columns: ParsedColumn[]
  rows: string[][]
  warnings: string[]
}

const PAD = (value: number) => String(value).padStart(2, '0')

/** 全角字符转半角（含全角空格与 BOM），避免"核准文号"与"核准文号"看似相同却匹配不上 */
export function toHalfWidth(input: string): string {
  return String(input ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
}

/** 表头归一化：去 BOM、全角转半角、压缩空白、trim */
export function normalizeLabel(raw: string): string {
  return toHalfWidth(raw).replace(/\s+/g, ' ').trim()
}

/** 业务键归一化：去掉所有空白并统一大写 */
export function normalizeKey(raw: string): string {
  return toHalfWidth(raw).replace(/\s+/g, '').toUpperCase()
}

/** 单元格值统一转字符串：日期按本地时区格式化，数字保留原样，空值留空串 */
export function formatCell(value: unknown): string {
  if (value === null || value === undefined)
    return ''
  if (value instanceof Date) {
    const date = `${value.getFullYear()}-${PAD(value.getMonth() + 1)}-${PAD(value.getDate())}`
    const hh = value.getHours()
    const mm = value.getMinutes()
    const ss = value.getSeconds()
    return (hh || mm || ss) ? `${date} ${PAD(hh)}:${PAD(mm)}:${PAD(ss)}` : date
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      return ''
    return String(value)
  }
  if (typeof value === 'boolean')
    return value ? 'true' : 'false'
  return String(value)
}

const OLE_SIGNATURE = Buffer.from('d0cf11e0a1b11ae1', 'hex')

function validateXlsx(buffer: Buffer) {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034B50)
    throw new Error('文件实际内容不是 XLSX 工作簿')

  let expanded = 0
  const parts = unzipSync(buffer, { filter(entry) {
    expanded += entry.originalSize
    if (expanded > 128 * 1024 * 1024)
      throw new Error('工作簿解压后超过 128 MB')
    // 只解出类型清单，工作簿数据由后续的 SheetJS 解析。
    return entry.name === '[Content_Types].xml'
  } })
  const contentTypes = parts['[Content_Types].xml']
  if (!contentTypes || !Buffer.from(contentTypes).includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'))
    throw new Error('文件实际内容不是 XLSX 工作簿')
}

function validateXls(buffer: Buffer) {
  let records: Uint8Array | undefined = buffer
  if (buffer.subarray(0, OLE_SIGNATURE.length).equals(OLE_SIGNATURE)) {
    const compound = XLSX.CFB.read(buffer, { type: 'buffer' })
    records = (XLSX.CFB.find(compound, 'Workbook') ?? XLSX.CFB.find(compound, 'Book'))?.content
  }
  if (!records || records.length < 8 || records[0] !== 0x09 || ![0, 2, 4, 8].includes(records[1]))
    throw new Error('文件实际内容不是 XLS 工作簿')
}

/** 保留常见的逗号、制表符、分号和竖线分隔，跳过引号内的内容。 */
function csvSeparator(text: string) {
  const counts = new Map([['|', 0], [';', 0], ['\t', 0], [',', 0]])
  let quoted = false
  for (const character of text.slice(0, 1024)) {
    if (character === '"')
      quoted = !quoted
    else if (!quoted && counts.has(character))
      counts.set(character, counts.get(character)! + 1)
  }
  return [...counts].reduce((best, current) => current[1] >= best[1] ? current : best)[0]
}

/**
 * 解析 Excel / CSV：取第一个工作表、首行表头、空行跳过、空单元格留空串。
 *
 * 刻意不做类型推断（不把 "00123" 变 123），保持"字符串原样"口径；
 * 因此数字格式存储的编码在 Excel 里本身已丢前导零，这里不做二次加工。
 */
export function parseWorkbook(buffer: Buffer, fileName: string, selectedSheet?: string): ParsedSheet {
  const extension = extname(fileName || '').toLowerCase()
  if (!['.xlsx', '.xls', '.csv'].includes(extension))
    throw new BadRequestException('仅支持 .xlsx / .xls / .csv')
  if (!buffer?.length)
    throw new BadRequestException('文件为空')
  if (buffer.length > MAX_FILE_BYTES)
    throw new BadRequestException(`单文件上限 ${MAX_FILE_BYTES / 1024 / 1024} MB`)

  let maintenanceCsv = false
  let workbook: XLSX.WorkBook
  try {
    if (extension === '.csv') {
      const encoding = buffer[0] === 0xFF && buffer[1] === 0xFE
        ? 'utf-16le'
        : buffer[0] === 0xFE && buffer[1] === 0xFF ? 'utf-16be' : 'utf-8'
      let csvText = new TextDecoder(encoding, { fatal: true }).decode(buffer)
      if (/(?![\t\r\n])\p{Cc}/u.test(csvText))
        throw new Error('CSV 内容必须是文本')
      const firstLine = csvText.split(/\r?\n/, 1)[0]
      if (firstLine === MAINTENANCE_CSV_MARKER) {
        maintenanceCsv = true
        csvText = csvText.slice(firstLine.length).replace(/^\r?\n/, '')
      }
      // 以 sep 指令进入 SheetJS 的文本解析分支，避免自动识别 HTML/XML 等其他格式。
      if (!/^sep=.(?:\r\n|\r|\n)/.test(csvText))
        csvText = `sep=${csvSeparator(csvText)}\n${csvText}`
      workbook = XLSX.read(csvText, { type: 'string', raw: true })
    }
    else {
      if (extension === '.xlsx')
        validateXlsx(buffer)
      else
        validateXls(buffer)
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: true })
    }
  }
  catch (error) {
    throw new BadRequestException(`文件解析失败：${(error as Error).message || '无法读取表格'}`)
  }

  const sheetName = selectedSheet || workbook.SheetNames[0]
  if (!sheetName)
    throw new BadRequestException('文件中没有工作表')

  if (!Object.hasOwn(workbook.Sheets, sheetName))
    throw new BadRequestException('选择的工作表不存在')
  const sheet = workbook.Sheets[sheetName]
  /**
   * 上限按实测数据范围判定，不按 dimension 声明范围。
   * Excel 整行复制、下拉套格式会把「有格式无内容」的空单元格写进文件，
   * dimension 随之膨胀到 XFA/XFD 这类极限列（实测某 65 行文件声明 16381 列，
   * 其中只有 528 个格有值，实际只用到 A~P）；SheetJS 解析时已丢弃这些纯样式格。
   */
  const declared = XLSX.utils.decode_range(sheet['!ref'] || 'A1')
  const used = measureDataRange(sheet)
  const range = used ?? declared
  const warnings: string[] = []
  if (used) {
    const declaredSize = { cols: declared.e.c - declared.s.c + 1, rows: declared.e.r - declared.s.r + 1 }
    const usedSize = { cols: used.e.c - used.s.c + 1, rows: used.e.r - used.s.r + 1 }
    if (usedSize.cols < declaredSize.cols || usedSize.rows < declaredSize.rows) {
      warnings.push(`文件声明范围 ${declaredSize.cols} 列 × ${declaredSize.rows} 行，实际有值 ${usedSize.cols} 列 × ${usedSize.rows} 行，已按实际范围导入`)
      // 收窄 !ref，避免 sheet_to_json 按声明范围补齐出上万个空列。
      sheet['!ref'] = XLSX.utils.encode_range(used)
    }
  }
  if (range.e.c - range.s.c + 1 > MAX_COLUMNS || range.e.r - range.s.r > MAX_ROWS)
    throw new BadRequestException(`工作表范围超过上限（数据行 ${MAX_ROWS}，列 ${MAX_COLUMNS}），请拆分后再导入`)
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
    blankrows: true,
  })
  if (maintenanceCsv) {
    for (const row of matrix) {
      row.forEach((value, index) => {
        if (typeof value === 'string' && value.startsWith('\''))
          row[index] = value.slice(1)
      })
    }
  }
  if (!matrix.length)
    return { sheetName, sheetNames: workbook.SheetNames, columns: [], rows: [], rowNumbers: [], warnings, errors: [{ row: 1, reason: '工作表为空，请选择包含表头的工作表' }] }

  const headerRow = matrix[0] ?? []
  if (!headerRow.some(value => formatCell(value).trim()))
    return { sheetName, sheetNames: workbook.SheetNames, columns: [], rows: [], rowNumbers: [], warnings, errors: [{ row: range.s.r + 1, reason: '文件必须包含表头，不能导入没有列的文件' }] }
  const columns = buildColumns(headerRow)
  if (columns.length > MAX_COLUMNS)
    throw new BadRequestException(`列数超过上限 ${MAX_COLUMNS}`)

  const rows: string[][] = []
  const errors: ParsedSheet['errors'] = []
  headerRow.forEach((value, index) => {
    const length = normalizeLabel(formatCell(value)).length
    if (length > MAX_HEADER_LENGTH)
      warnings.push(`第 ${index + 1} 列表头 ${length} 字，已截断为前 ${MAX_HEADER_LENGTH} 字`)
  })
  const rowNumbers: number[] = []
  for (const [offset, raw] of matrix.slice(1).entries()) {
    const rowNumber = range.s.r + offset + 2
    const cells = columns.map((_, index) => {
      const text = formatCell((raw as unknown[])?.[index])
      if (text.length > MAX_CELL_LENGTH) {
        errors.push({ row: rowNumber, column: columns[index].label, reason: `超过 ${MAX_CELL_LENGTH} 字，已阻止导入，请修改原文件` })
        return text
      }
      return text
    })
    if (cells.every(cell => !cell.trim()))
      continue
    rows.push(cells)
    rowNumbers.push(rowNumber)
    if (rows.length > MAX_ROWS)
      throw new BadRequestException(`数据行数超过上限 ${MAX_ROWS}，请拆分后再导入`)
  }

  return { sheetName, sheetNames: workbook.SheetNames, columns, rows, rowNumbers, errors, warnings }
}

/** A1 形式地址解析为 0 基行列；非法地址返回 undefined */
function decodeAddress(address: string): { r: number, c: number } | undefined {
  let column = 0
  let index = 0
  for (; index < address.length; index++) {
    const code = address.charCodeAt(index)
    if (code < 65 || code > 90)
      break
    column = column * 26 + (code - 64)
  }
  if (!column || index === address.length)
    return undefined
  const row = Number(address.slice(index))
  if (!Number.isInteger(row) || row < 1)
    return undefined
  return { r: row - 1, c: column - 1 }
}

/**
 * 实测数据范围：只统计带值或公式的单元格。
 *
 * SheetJS 会把「只有样式没有内容」的空单元格丢弃（上万个空格解析后只剩 keys 里的有值格），
 * 因此这里统计到的是用户真正填过的区域，可作为行列上限与列定义的基准。
 */
function measureDataRange(sheet: XLSX.WorkSheet): XLSX.Range | undefined {
  let minRow = Number.POSITIVE_INFINITY
  let minColumn = Number.POSITIVE_INFINITY
  let maxRow = -1
  let maxColumn = -1
  for (const key of Object.keys(sheet)) {
    if (key.charCodeAt(0) === 33)
      continue
    const cell = (sheet as Record<string, XLSX.CellObject>)[key]
    if (!cell || (cell.v === undefined && cell.f === undefined))
      continue
    const address = decodeAddress(key)
    if (!address)
      continue
    if (address.r < minRow)
      minRow = address.r
    if (address.c < minColumn)
      minColumn = address.c
    if (address.r > maxRow)
      maxRow = address.r
    if (address.c > maxColumn)
      maxColumn = address.c
  }
  if (maxRow < 0)
    return undefined
  return { s: { r: minRow, c: minColumn }, e: { r: maxRow, c: maxColumn } }
}

/** 表头构造：空表头补「列N」、重复表头追加 (2)(3)、超长截断 */
function buildColumns(headerRow: unknown[]): ParsedColumn[] {
  const used = new Set<string>()
  const columns: ParsedColumn[] = []
  headerRow.forEach((raw, index) => {
    let label = normalizeLabel(formatCell(raw))
    if (!label)
      label = `列${index + 1}`
    if (label.length > MAX_HEADER_LENGTH)
      label = label.slice(0, MAX_HEADER_LENGTH)
    const base = label
    let count = 1
    while (used.has(normalizeKey(label))) {
      const suffix = `(${++count})`
      label = `${base.slice(0, MAX_HEADER_LENGTH - suffix.length)}${suffix}`
    }
    used.add(normalizeKey(label))
    columns.push({ label, labelKey: normalizeKey(label) || `col${index + 1}`, ord: index })
  })
  return columns
}
