import { createHash } from 'node:crypto'

import { normalizeKey } from './workbook'

/**
 * 业务键规范化：去空白、全角转半角、统一大写。
 *
 * "国药准字H0001" 与 "国药准字 h0001 " 必须落到同一个匹配值，
 * 否则重新导入会把同一行当成两行。
 */
export function normalizeBusinessKey(raw: string | null | undefined): string {
  return normalizeKey(raw ?? '').slice(0, 200)
}

/** 按列标识排序并编码列值，单元格内的字符不会混淆列边界。 */
export function hashCells(cells: Record<string, string>): string {
  const entries = Object.keys(cells).sort().map(key => [key, cells[key] ?? ''])
  return createHash('sha1').update(JSON.stringify(entries)).digest('hex')
}
