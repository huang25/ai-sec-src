import type { CompiledDocTemplate, DocColumn, DocContent, DocField, DocFieldOverride, DocFieldPolicy, DocRow, DocTarget, DocValidationReport } from './doc-engine.types'
import type { XmlDocument as Document, XmlElement as Element, XmlNode as Node } from './ooxml'
import { DOC_ENGINE_VERSION, DOC_SCHEMA_VERSION } from './doc-engine.types'
import { assertSafeXmlParts, attr, canonical, children, createW, descendants, first, parseXml, readPackage, serializeXml, setText, sha256, stableJson, STATIC_SCOPE, textOf, W_NS, wordParts, writePackage, XML_NS } from './ooxml'

export class DocEngineError extends Error {
  constructor(message: string, public readonly report?: DocValidationReport) {
    super(message)
    this.name = 'DocEngineError'
  }
}

const MANUAL = /签名|签字|签章|审批|审核意见|批准意见|评语|成绩|得分|反思|达成度|版本记录/
const PLACEHOLDER = /\{\{\s*([^{}:：?]+?)\s*(?:[:：]\s*([^{}]*?))?\s*(\?)?\s*\}\}/g
const HINT = /^(?:[（(]?(?:填写|留白|示例|说明|提示|请填|课后填写)|[x＊*＿_—-]{2,}|分班级写)/i
const LABEL = /(?:名称|代码|编号|学分|学时|课时|学期|学年|专业|班级|学院|部门|教师|职称|日期|时间|地点|姓名|学号|课程性质|课程类别|课程归属|主题|目标|重点|难点|教学方法|教学资源|课程思政|签名|签字|成绩|得分|反思|评语|意见|批准|制订人|审核人|修订人)$/
const KNOWN_COLUMN = /序号|周次|课次|节次|环节|任务|项目|内容|学时|课时|时间|地点|要求|教师活动|学生活动|备注|分值|得分|姓名|学号|班级/
const INDEX_COLUMN = /^(?:序号|周次|课次|节次|环节|任务|项目)(?:名称|号)?$/
/** Template placeholder words that must not survive rendering. */
const BANNED = /\b[xX]{4,}\b|202X年|分班级写/
const TICK = /[□☑]\s*([^\s□☑]{1,24})/g
const TICK_TRUE = /^(?:true|[1y是☑]|yes|勾选)$/i
const TICK_FALSE = /^(?:false|[0n否□]|no|不勾选)$/i
/** 试渲染标记：预览只标注字段写入位置，不填真实值。 */
export const DOC_PREVIEW_MARKER = '{{xxxx}}'
/** 渲染选项：preview 仅用于模板编制试渲染，放行预览标记，其余校验照常。 */
export interface DocRenderOptions { preview?: boolean }

function hasUnsafeXmlChar(value: string, preview = false): boolean {
  const text = preview ? value.split(DOC_PREVIEW_MARKER).join('') : value
  return /\{\{[^{}]+\}\}/.test(text) || Array.from(text).some((char) => {
    const code = char.charCodeAt(0)
    return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31)
  })
}

function report(contract?: Partial<CompiledDocTemplate>): DocValidationReport {
  return { passed: true, checks: [], missingFields: [], warnings: [], engineVersion: DOC_ENGINE_VERSION, sourceHash: contract?.sourceHash ?? '', contractHash: contract?.contractHash ?? '', scope: STATIC_SCOPE }
}
function check(result: DocValidationReport, code: string, passed: boolean, message: string, field?: string): void {
  result.checks.push({ code, passed, message, ...(field ? { field } : {}) })
  if (!passed)
    result.passed = false
}
export function hashContract(contract: CompiledDocTemplate): string {
  const { contractHash: _hash, ...rest } = contract
  return sha256(stableJson(rest))
}
function manual(name: string): boolean {
  return MANUAL.test(name)
}
/** 字段策略只有「可留白」与「人工填写」；必填已下线，模板语法里的 `?` 不再生效。 */
function policy(name: string): DocFieldPolicy {
  return manual(name) ? 'manual' : 'optional'
}
function cleanLabel(value: string): string {
  return value.trim().replace(/[：:]\s*$/, '').trim()
}
function isHint(value: string): boolean {
  return !value.trim() || HINT.test(value.trim()) || /^\{\{[^{}]+\}\}$/.test(value.trim())
}
function parentIs(node: Node, local: string): boolean {
  let parent = node.parentNode
  while (parent?.nodeType === 1) {
    if ((parent as Element).namespaceURI === W_NS && (parent as Element).localName === local)
      return true
    parent = parent.parentNode
  }
  return false
}
function paragraphs(document: Document): Element[] {
  return descendants(document, 'p')
}
function tables(document: Document): Element[] {
  return descendants(document, 'tbl').filter(table => !parentIs(table, 'tbl'))
}
function rowCells(row: Element): { cell: Element, col: number, span: number }[] {
  const before = attr(first(first(row, 'trPr') ?? row, 'gridBefore'), 'val')
  let col = before ? Number(before) : 0
  if (!Number.isSafeInteger(col) || col < 0 || col > 1000)
    throw new DocEngineError('INVALID_GRID: unsupported leading table grid')
  return children(row, 'tc').map((cell) => {
    const raw = attr(first(first(cell, 'tcPr') ?? cell, 'gridSpan'), 'val')
    const span = raw ? Number(raw) : 1
    if (!Number.isSafeInteger(span) || span < 1 || span > 100)
      throw new DocEngineError('INVALID_GRIDSPAN: unsupported table grid')
    const item = { cell, col, span }
    col += span
    return item
  })
}
function continuation(cell: Element): boolean {
  const merge = first(first(cell, 'tcPr') ?? cell, 'vMerge')
  return !!merge && attr(merge, 'val') !== 'restart'
}
function locateCell(document: Document, target: DocTarget): Element {
  const table = tables(document)[target.tableIndex!]
  const row = table && children(table, 'tr')[target.rowIndex!]
  const item = row && rowCells(row).find(item => target.colIndex! >= item.col && target.colIndex! < item.col + item.span)
  if (!item)
    throw new DocEngineError('TARGET_NOT_FOUND: cell address is out of bounds')
  if (continuation(item.cell))
    throw new DocEngineError('VMERGE_CONTINUATION: writing a vertically merged continuation cell is forbidden')
  return item.cell
}
function complexCell(cell: Element): boolean {
  return ['tbl', 'drawing', 'pict', 'object', 'sdt', 'fldChar', 'instrText', 'altChunk', 'sectPr', 'hyperlink', 'bookmarkStart', 'bookmarkEnd', 'footnoteReference', 'endnoteReference', 'commentRangeStart', 'commentRangeEnd'].some(local => descendants(cell, local).length > 0)
}
/** 一句话以上的正文即使以「一、」「（一）」开头也不算标题（如「（一）加强组织领导。各单位要…」）。 */
function sentenceLike(text: string): boolean {
  return text.split(/[。；;]/).filter(part => part.trim()).length > 1
}
/** 目录行：引导线（……/⋯⋯/.../···）加页码，或制表符后接页码；不是标题，也不是正文槽位。 */
const TOC_LINE = /(?:[…⋯]{2,}|\.{3,}|[·・]{2,}|\t)\s*\d{1,4}\s*$/
function isTocLine(text: string): boolean {
  return text.length <= 120 && TOC_LINE.test(text.trim())
}
function headingLevel(paragraph: Element): number {
  const text = textOf(paragraph).trim()
  if (!text || text.length > 100)
    return 0
  // 目录条目与正文章节标题同名，若不排除会产生重复章节。
  if (isTocLine(text))
    return 0
  const style = attr(first(first(paragraph, 'pPr') ?? paragraph, 'pStyle'), 'val')
  const match = /^(?:Heading|标题)\s*([1-6])$/i.exec(style)
  if (match)
    return Number(match[1])
  if (sentenceLike(text))
    return 0
  if (/^(?:[一二三四五六七八九十]+[、．.]|第[一二三四五六七八九十\d]+[章节部分]|\d+[．.、]\s*)/.test(text))
    return 1
  if (/^[（(][一二三四五六七八九十\d]+[）)]/.test(text))
    return 2
  return 0
}
/**
 * 段落内的 Word 域区间（页码、日期、TOC 缓存等），以 `w:t` 字符偏移表示。
 * 域内的文本不参与占位符识别，但同段域外的文本照常识别。
 */
function fieldTextRanges(paragraph: Element): { start: number, end: number }[] {
  const ranges: { start: number, end: number }[] = []
  let cursor = 0
  let depth = 0
  let begin = 0
  for (const run of descendants(paragraph, 'r')) {
    const text = children(run, 't').map(node => node.textContent ?? '').join('')
    if (!depth && children(run, 'instrText').length)
      ranges.push({ start: cursor, end: cursor + text.length })
    for (const control of children(run, 'fldChar')) {
      const type = attr(control, 'fldCharType')
      if (type === 'begin') {
        if (!depth)
          begin = cursor
        depth++
      }
      else if (type === 'end') {
        depth = Math.max(0, depth - 1)
        if (!depth)
          ranges.push({ start: begin, end: cursor + text.length })
      }
    }
    cursor += text.length
  }
  if (depth)
    ranges.push({ start: begin, end: cursor })
  return ranges
}
function insideFieldText(ranges: { start: number, end: number }[], index: number): boolean {
  return ranges.some(range => index >= range.start && index < range.end)
}
/** 用等长空格遮蔽域文本，保证偏移不变，避免域内容误触发占位符/标题/勾选判定。 */
function blankFieldText(text: string, ranges: { start: number, end: number }[]): string {
  let masked = text
  for (const range of ranges) {
    const length = Math.max(0, Math.min(range.end, masked.length) - range.start)
    masked = masked.slice(0, range.start) + ' '.repeat(length) + masked.slice(range.start + length)
  }
  return masked
}
/** 目标文本存在且不在域区间内。 */
function textTargetMissing(node: Element, find: string): boolean {
  const index = textOf(node).indexOf(find)
  return index < 0 || insideFieldText(fieldTextRanges(node), index)
}
/**
 * 跨段落的域（如 TOC）整段排除；段落内自闭合的域（页码等）只遮蔽域文本，
 * 以便页脚「文件编号：占位符 + 第 X 页页码域」这类段落仍可参数化。
 */
function excludedParagraphs(document: Document): Set<Element> {
  const excluded = new Set<Element>()
  let depth = 0
  for (const paragraph of paragraphs(document)) {
    const startDepth = depth
    for (const control of descendants(paragraph, 'fldChar')) {
      const type = attr(control, 'fldCharType')
      if (type === 'begin')
        depth++
      if (type === 'end')
        depth = Math.max(0, depth - 1)
    }
    const style = attr(first(first(paragraph, 'pPr') ?? paragraph, 'pStyle'), 'val')
    if (startDepth || depth || /^(?:TOC|目录)\s*\d*$/i.test(style)
      || (parentIs(paragraph, 'sdt') && /TOC|目录|Table of Contents/i.test(paragraph.parentNode?.parentNode?.textContent ?? ''))) {
      excluded.add(paragraph)
    }
  }
  return excluded
}
function sectionBody(anchor: Element): Element[] {
  const result: Element[] = []
  const level = headingLevel(anchor) || 1
  let next = anchor.nextSibling
  while (next) {
    if (next.nodeType === 1) {
      const element = next as Element
      if (element.namespaceURI === W_NS && element.localName === 'p') {
        const nextLevel = headingLevel(element)
        if (nextLevel && nextLevel <= level)
          break
        result.push(element)
      }
      else if (element.namespaceURI === W_NS && ['tbl', 'sectPr', 'sdt'].includes(element.localName)) {
        break
      }
    }
    next = next.nextSibling
  }
  return result
}
/**
 * 标题/单元格正文恰好只有一条「纯占位符段落」时，该占位符就是整段正文。
 * 返回它对应的 text 字段，供调用方升级为 section；否则返回 undefined。
 */
function solePlaceholderField(body: Element[], part: string, ps: Element[], fields: Map<string, DocField>): DocField | undefined {
  const filled = body.filter(paragraph => textOf(paragraph).trim())
  if (filled.length !== 1 || !/^\s*\{\{\s*[^{}:：?]+?\s*(?:[:：][^{}]*?)?\s*\??\s*\}\}\s*$/.test(textOf(filled[0])))
    return undefined
  const paragraph = filled[0]
  return [...fields.values()].find((field) => {
    if (field.kind !== 'text' || field.targets.length !== 1)
      return false
    const target = field.targets[0]
    return target.type === 'text' && target.part === part && ps[target.paragraphIndex!] === paragraph
  })
}

/**
 * 按章节锚点（标题/单元格标题）反查唯一字段。
 * 只接受锚点唯一命中的情况，避免同名标题把覆盖写到错误的字段。
 */
function anchoredField(fields: Map<string, DocField>, key: string): DocField | undefined {
  const matches = [...fields.values()].filter((field) => {
    const target = field.targets.length === 1 ? field.targets[0] : undefined
    return !!target && (target.type === 'section' || target.type === 'cell_para_after') && target.anchor === key
  })
  return matches.length === 1 ? matches[0] : undefined
}

/** Compile immutable template bytes into an explicit, reusable write contract. No model or filesystem access. */
export function compileDocx(buffer: Buffer, options: { overrides?: DocFieldOverride[] } = {}): { contract: CompiledDocTemplate, report: DocValidationReport } {
  const entries = readPackage(buffer)
  assertSafeXmlParts(entries)
  const parts = wordParts(entries)
  const fields = new Map<string, DocField>()
  const warnings: string[] = []
  const headings: string[] = []
  const result = report({ sourceHash: sha256(buffer) })
  const add = (field: DocField) => {
    const existing = fields.get(field.key)
    if (existing && existing.kind !== field.kind) {
      check(result, 'FIELD_KIND_COLLISION', false, 'One key maps to incompatible field kinds', field.key)
      return
    }
    if (existing) {
      if ((existing.policy === 'manual') !== (field.policy === 'manual'))
        check(result, 'FIELD_POLICY_COLLISION', false, 'A key is reused for both manual and generated regions; use distinct keys', field.key)
      for (const target of field.targets) {
        if (!existing.targets.some(item => stableJson(item) === stableJson(target)))
          existing.targets.push(target)
      }
      if (field.policy === 'manual' || (field.policy === 'required' && existing.policy !== 'manual'))
        existing.policy = field.policy
      return
    }
    if (fields.size >= 1000) {
      check(result, 'FIELD_LIMIT', false, 'Templates may contain at most 1000 distinct fields')
      return
    }
    fields.set(field.key, field)
  }
  for (const part of parts) {
    const document = parseXml(entries.get(part)!)
    const root = document.documentElement
    if (root.namespaceURI !== W_NS)
      throw new DocEngineError('OOXML_NAMESPACE: only transitional WordprocessingML is supported')
    const expectedRoot = part === 'word/document.xml' ? 'document' : part.includes('/header') ? 'hdr' : 'ftr'
    if (root.localName !== expectedRoot)
      throw new DocEngineError('OOXML_ROOT: document/header/footer root does not match its package part')
    const ps = paragraphs(document)
    const excluded = excludedParagraphs(document)
    const explicitCells = new Set<Element>()
    if (descendants(document, 'tbl').some(table => parentIs(table, 'tbl')))
      check(result, 'NESTED_TABLE', false, `Nested tables require an explicit supported mapping: ${part}`)
    if (descendants(document, 'altChunk').length)
      check(result, 'ALTCHUNK_UNSUPPORTED', false, `External document chunks are unsupported: ${part}`)
    if (descendants(document, 'r').some(run => children(run, 'rPr').length > 1))
      check(result, 'DUPLICATE_RUN_PROPERTIES', false, `Duplicate run property nodes in source: ${part}`)
    if (descendants(document, 'ins').length || descendants(document, 'del').length)
      check(result, 'TRACKED_CHANGES', false, `Accept tracked changes before compiling: ${part}`)
    let tocLines = 0
    ps.forEach((paragraph, paragraphIndex) => {
      if (excluded.has(paragraph))
        return
      const text = textOf(paragraph)
      const fieldRanges = fieldTextRanges(paragraph)
      const masked = blankFieldText(text, fieldRanges)
      // 目录条目只是正文里的示例文字：不登记标题、不解析占位符。
      if (isTocLine(text)) {
        tocLines += 1
        return
      }
      if (headingLevel(paragraph) && !parentIs(paragraph, 'tc') && !headings.includes(text.trim()))
        headings.push(text.trim())
      for (const match of text.matchAll(new RegExp(PLACEHOLDER.source, 'g'))) {
        if (insideFieldText(fieldRanges, match.index ?? 0))
          continue
        const key = match[1].trim()
        // 空占位符 {{}} / {{ }} 只是普通花括号文本，不产生字段，也不算错。
        if (!key)
          continue
        if (key.length > 100) {
          check(result, 'FIELD_KEY', false, 'Field keys must be 1–100 characters')
          continue
        }
        if (parentIs(paragraph, 'txbxContent')) {
          check(result, 'TEXTBOX_UNSUPPORTED', false, 'Text box fields require explicit supported mapping', key)
          continue
        }
        let ancestor = paragraph.parentNode
        let invalidMerge = false
        const preceding = masked.slice(0, match.index).replace(/\{\{[^{}]+\}\}/g, '').split(/[;；，,|/\n]/).pop() ?? ''
        let contextualManual = new RegExp(`(?:${MANUAL.source})[：:\\s）)]*$`).test(preceding)
        while (ancestor && ancestor.nodeType === 1) {
          if ((ancestor as Element).namespaceURI === W_NS && (ancestor as Element).localName === 'tc') {
            explicitCells.add(ancestor as Element)
            invalidMerge = continuation(ancestor as Element)
            const row = ancestor.parentNode as Element
            const cells = rowCells(row)
            const index = cells.findIndex(item => item.cell === ancestor)
            if (index > 0 && manual(textOf(cells[index - 1].cell)))
              contextualManual = true
            break
          }
          ancestor = ancestor.parentNode
        }
        if (invalidMerge) {
          check(result, 'VMERGE_CONTINUATION', false, 'Explicit placeholder lies in a vertical merge continuation', key)
          continue
        }
        add({ key, label: key, kind: 'text', policy: contextualManual ? 'manual' : policy(key), hint: (match[2] ?? '').trim(), targets: [{ type: 'text', part, paragraphIndex, find: match[0] }] })
      }
      // 合法的与空的花括号组都不算残留；剩下的才判断是不是写错了占位符。
      const residual = masked.replace(new RegExp(PLACEHOLDER.source, 'g'), '').replace(/\{\{\s*\}\}/g, '')
      // 左双括号 + 内容 + 单个右括号（如 {{字段01}）几乎可以确定是占位符写错，编译期直接拦下。
      const nearMiss = /\{\{[^{}]*\}(?!\})/.test(residual)
      check(result, 'MALFORMED_PLACEHOLDER', !nearMiss, `Unbalanced or unsupported placeholder syntax in ${part}`)
      // 孤立的 {{ 或 }} 按普通文字保留，只提示，不阻塞编制。
      if (!nearMiss && /\{\{|\}\}/.test(residual))
        warnings.push(`${part}：「${text.trim().slice(0, 40)}」含孤立花括号，已按普通文字处理`)
      const inlineManual = !masked.includes('{{') && !headingLevel(paragraph)
        ? /^\s*(.{0,16}(?:签名|签字|签章|审批意见|审核意见|批准意见|评语|成绩|得分|教学反思(?:与改进)?))[：:]\s*(.+)$/.exec(masked)
        : null
      if (inlineManual) {
        const key = inlineManual[1].trim()
        let ancestor = paragraph.parentNode
        let invalidMerge = false
        while (ancestor) {
          if (ancestor.nodeType === 1 && (ancestor as Element).namespaceURI === W_NS && (ancestor as Element).localName === 'tc') {
            invalidMerge = continuation(ancestor as Element)
            explicitCells.add(ancestor as Element)
            break
          }
          ancestor = ancestor.parentNode
        }
        if (invalidMerge) {
          check(result, 'VMERGE_CONTINUATION', false, 'Manual inline value lies in a vertical merge continuation', key)
        }
        else {
          add({ key, label: key, kind: 'text', policy: 'manual', hint: 'Manual signature/evaluation value is cleared while its label remains.', sample: inlineManual[2], targets: [{ type: 'text', part, paragraphIndex, find: inlineManual[2] }] })
        }
      }
      // Tick boxes are fixed choices in the template: AI may only confirm a value,
      // never invent a new option or write arbitrary text into the checkbox.
      if (!masked.includes('{{') && !headingLevel(paragraph)) {
        const ticks = [...masked.matchAll(new RegExp(TICK.source, 'g'))]
        if (ticks.length) {
          const firstIndex = ticks[0].index ?? 0
          const prefix = masked.slice(0, firstIndex).replace(/[：:；;，,\s|/]+$/, '').trim()
          const group = prefix && prefix.length <= 24 && !manual(prefix) ? cleanLabel(prefix) : `勾选${paragraphIndex + 1}`
          const options = [...new Set(ticks.map(tick => tick[1].trim().replace(/[、，,；;。.]+$/, '')).filter(Boolean))]
          for (const tick of ticks) {
            const option = tick[1].trim().replace(/[、，,；;。.]+$/, '')
            if (!option || option.length > 24)
              continue
            const key = `${group}_${option}`.slice(0, 100)
            if (fields.has(key))
              continue
            add({ key, label: option, kind: 'tick', policy: 'optional', hint: `勾选「${option}」；不勾选则保持原样。`, fixedValue: tick[0].startsWith('☑'), options, group, targets: [{ type: 'tick', part, paragraphIndex, find: tick[0], anchor: group, group }] })
          }
        }
      }
      // Header/footer fixed placeholders (e.g. xxxxx course name) use the part_replace
      // target so the renderer can report them as a distinct gate.
      if (part !== 'word/document.xml' && !masked.includes('{{') && !headingLevel(paragraph)) {
        const find = /x{4,}|X{4,}|_{4,}/.exec(masked)?.[0]
        if (find) {
          const prefix = masked.slice(0, masked.indexOf(find)).replace(/[：:；;，,\s]+$/, '').trim()
          const key = `页眉页脚_${cleanLabel(prefix || `第${paragraphIndex + 1}段`)}`.slice(0, 100)
          if (!fields.has(key)) {
            add({ key, label: cleanLabel(prefix || '页眉页脚'), kind: 'text', policy: 'optional', hint: '页眉页脚固定占位替换', sample: find, targets: [{ type: 'part_replace', part, paragraphIndex, find }] })
          }
        }
      }
    })
    if (tocLines)
      warnings.push(`${part}：忽略 ${tocLines} 行目录（引导线+页码），未作为标题、章节或字段`)
    tables(document).forEach((table, tableIndex) => {
      const rows = children(table, 'tr')
      const headerCells = rows[0] ? rowCells(rows[0]) : []
      const header = headerCells.map(item => textOf(item.cell).trim())
      const dynamic = rows.length >= 2 && header.length >= 2 && header.every(value => !!value && value.length <= 40 && !value.includes('{{'))
        && INDEX_COLUMN.test(header[0]) && header.filter(value => KNOWN_COLUMN.test(value)).length >= 2
      if (dynamic) {
        const columns: DocColumn[] = headerCells.map((item, index) => ({ key: header[index], label: header[index], colIndex: item.col, required: false }))
        const duplicate = new Set(header).size !== header.length
        if (duplicate || headerCells.some(item => item.span !== 1)) {
          check(result, 'DYNAMIC_HEADER', false, 'Dynamic tables require unique, unmerged column headers', `表格${tableIndex + 1}`)
          return
        }
        let endRowIndex = 1
        while (endRowIndex < rows.length && !/^(?:合计|总计|小计|签名|审核)/.test(textOf(rowCells(rows[endRowIndex])[0]?.cell ?? rows[endRowIndex]).trim()))
          endRowIndex++
        const sampleRows = rows.slice(1, endRowIndex)
        if (!sampleRows.length || sampleRows.some(row => rowCells(row).some(item => continuation(item.cell) || !!first(first(item.cell, 'tcPr') ?? item.cell, 'vMerge')))) {
          check(result, 'DYNAMIC_MERGE', false, 'Dynamic sample rows cannot contain vertical merges', `表格${tableIndex + 1}`)
          return
        }
        if (sampleRows.some(row => rowCells(row).length !== columns.length || rowCells(row).some(item => item.span !== 1 || complexCell(item.cell)))) {
          check(result, 'DYNAMIC_STRUCTURE', false, 'Dynamic sample rows must have simple cells matching all headers', `表格${tableIndex + 1}`)
          return
        }
        // Placeholder text in sample rows belongs to the loop, not to separate fixed text writes.
        const sampleParagraphs = new Set(sampleRows.flatMap(row => descendants(row, 'p')))
        for (const [fieldKey, existing] of fields) {
          existing.targets = existing.targets.filter(target => target.part !== part || target.type !== 'text' || !sampleParagraphs.has(ps[target.paragraphIndex!]))
          if (!existing.targets.length)
            fields.delete(fieldKey)
        }
        // Fixed grading sheets must never be repurposed as generated assessment results.
        const grading = header.some(value => /得分|成绩/.test(value))
        const key = `表格${tableIndex + 1}`
        add({ key, label: header.join(' / '), kind: 'table_row', policy: grading ? 'manual' : 'optional', hint: 'Rows follow the declared column keys; missing optional columns are cleared.', columns, targets: [{ type: 'row_loop', part, tableIndex, templateRowIndex: 1, endRowIndex, columns }] })
        if (sampleRows.length > 1)
          warnings.push(`${part} ${key}: ${sampleRows.length} original sample rows will be replaced by cloned rows.`)
        if (endRowIndex < rows.length)
          warnings.push(`${part} ${key}: fixed footer/totals are preserved, not recalculated; parameterize totals explicitly when they depend on generated rows.`)
        return
      }
      // Deterministic per-cell targets: same-cell label + content (cell_append) and
      // multi-paragraph cells (cell_para_after). AI can only refine their metadata.
      rows.forEach((row, rowIndex) => {
        rowCells(row).forEach((item) => {
          const cell = item.cell
          if (explicitCells.has(cell) || continuation(cell) || complexCell(cell))
            return
          const cellParagraphs = children(cell, 'p')
          const first = cellParagraphs[0]
          const firstText = first ? textOf(first).trim() : ''
          if (!firstText)
            return
          // Cells that hold tick boxes are handled by the tick targets; do not
          // also treat the same cell as an append/prose target.
          if (/[□☑]/.test(firstText))
            return
          const labelMatch = /^([^：:]{1,24})[：:]\s*(.*)$/.exec(firstText)
          if (labelMatch) {
            const label = cleanLabel(labelMatch[1])
            const restText = labelMatch[2].trim()
            if ((LABEL.test(label) || manual(label)) && isHint(restText) && !fields.has(label)) {
              add({ key: label, label, kind: 'text', policy: policy(label), hint: '格内标签后追加内容', sample: restText, targets: [{ type: 'cell_append', part, tableIndex, rowIndex, colIndex: item.col, anchor: label }] })
              explicitCells.add(cell)
              return
            }
          }
          const sectionLike = headingLevel(first) > 0 || /目标|内容|过程|评价|反思|建议|要求|任务|项目|实施|考核|思政/.test(firstText)
          if (cellParagraphs.length >= 2 && sectionLike
            && cellParagraphs.slice(1).every(value => isHint(textOf(value))) && !fields.has(firstText)) {
            add({ key: firstText, label: firstText, kind: 'section', policy: policy(firstText), hint: '单元格标题下正文', targets: [{ type: 'cell_para_after', part, tableIndex, rowIndex, colIndex: item.col, cellParagraphIndex: 0, anchor: firstText }] })
            explicitCells.add(cell)
          }
        })
      })
      rows.forEach((row, rowIndex) => {
        const cells = rowCells(row)
        for (let index = 0; index + 1 < cells.length; index++) {
          if (explicitCells.has(cells[index].cell)) {
            index++
            continue
          }
          const label = cleanLabel(textOf(cells[index].cell))
          const value = textOf(cells[index + 1].cell).trim()
          if (!label || label.length > 24 || label.includes('{{') || /[□☑]/.test(label) || (!LABEL.test(label) && !manual(label)))
            continue
          const existingField = fields.get(label)
          if (existingField?.targets.some(target => target.type === 'cell_append' || target.type === 'cell_para_after')) {
            index++
            continue
          }
          const targetCell = cells[index + 1].cell
          if (explicitCells.has(targetCell)) {
            index++
            continue
          }
          if (continuation(targetCell)) {
            check(result, 'VMERGE_CONTINUATION', false, 'Detected value cell is a vertical merge continuation; use its restart cell', label)
            index++
            continue
          }
          if (!isHint(value) && !manual(label)) {
            warnings.push(`${part}: preserved populated cell following “${label}”; no inferred write target.`)
            index++
            continue
          }
          if (complexCell(targetCell)) {
            check(result, 'COMPLEX_CELL', false, 'A generated cell contains fields, drawings, nested content or controls', label)
            index++
            continue
          }
          add({ key: label, label, kind: 'text', policy: policy(label), hint: 'Label/value cell', sample: value, targets: [{ type: 'cell', part, tableIndex, rowIndex, colIndex: cells[index + 1].col }] })
          index++
        }
      })
    })
    if (part === 'word/document.xml') {
      const body = first(root, 'body')
      if (!body)
        throw new DocEngineError('DOCX_BODY: missing body')
      for (const paragraph of children(body, 'p')) {
        if (excluded.has(paragraph) || !headingLevel(paragraph) || textOf(paragraph).includes('{{'))
          continue
        const key = textOf(paragraph).trim()
        const content = sectionBody(paragraph)
        const hasSubheading = content.some(item => headingLevel(item) > 0)
        const hasRealText = content.some(item => !isHint(textOf(item)))
        const followed = paragraph.nextSibling
        // A directly following table is the section content, not an empty prose slot.
        let after: Node | null = followed
        let hasTable = false
        while (after) {
          if (after.nodeType === 1) {
            const element = after as Element
            if (element.namespaceURI === W_NS && element.localName === 'tbl') {
              hasTable = true
              break
            }
            if (element.namespaceURI === W_NS && element.localName === 'p' && headingLevel(element) && headingLevel(element) <= headingLevel(paragraph))
              break
            if (element.namespaceURI === W_NS && element.localName === 'sectPr')
              break
          }
          after = after.nextSibling
        }
        if (hasTable)
          continue
        if (hasSubheading || (hasRealText && !manual(key)))
          continue
        if (content.some(item => descendants(item, 'drawing').length || descendants(item, 'pict').length)) {
          warnings.push(`Preserved illustrated section “${key}”; no inferred prose target.`)
          continue
        }
        if (fields.has(key))
          continue
        const target: DocTarget = { type: 'section', part, paragraphIndex: ps.indexOf(paragraph), anchor: key }
        const placeholder = solePlaceholderField(content, part, ps, fields)
        if (placeholder) {
          // 标题下只有一条占位符：由该字段承载整节正文，不能再按内联 text 写同一段落。
          placeholder.kind = 'section'
          placeholder.targets = [target]
        }
        else if (content.some(item => textOf(item).includes('{{'))) {
          check(result, 'SECTION_PLACEHOLDER_CONFLICT', false, 'Heading body placeholders must be alone on their own line and used once', key)
        }
        else {
          add({ key, label: key, kind: 'section', policy: policy(key), hint: 'Body prose after the declared heading; original instructions are cleared.', targets: [target] })
          if (!manual(key))
            warnings.push(`Section “${key}” is optional by default.`)
        }
      }
    }
    if (excluded.size)
      warnings.push(`${part}: Word field/TOC cache paragraphs are excluded; update fields in Office after rendering.`)
  }
  const overrides = new Set<string>()
  const staleOverrides: string[] = []
  for (const override of options.overrides ?? []) {
    if (overrides.has(override.key)) {
      check(result, 'OVERRIDE_DUPLICATE', false, 'Duplicate field override', override.key)
      continue
    }
    overrides.add(override.key)
    // 旧契约用标题名作为章节字段 key：前端会原样回传上次编制的字段快照，
    // 因此字段名未命中时按章节锚点别名再找一次，避免升级后旧覆盖全部失效。
    const field = fields.get(override.key) ?? anchoredField(fields, override.key)
    if (!field) {
      // 覆盖清单由界面按上次编制的字段快照自动生成，模板结构或识别规则变化后必然残留
      // 已不存在的字段名：按过期配置忽略并提示，不阻塞本次编制。
      staleOverrides.push(override.key)
      continue
    }
    if (override.policy && !['required', 'optional', 'manual'].includes(override.policy)) {
      check(result, 'OVERRIDE_POLICY', false, 'Invalid field policy', override.key)
      continue
    }
    if (field.policy === 'manual' && override.policy && override.policy !== 'manual') {
      check(result, 'MANUAL_POLICY_LOCKED', false, 'Automatically identified manual regions cannot be changed to generated fields', override.key)
      continue
    }
    // 必填策略已下线：覆盖只允许在「可留白」与「人工填写」之间切换。
    if (override.policy)
      field.policy = override.policy === 'manual' ? 'manual' : 'optional'
    if (override.label !== undefined)
      field.label = override.label.slice(0, 200)
    if (override.hint !== undefined)
      field.hint = override.hint.slice(0, 2000)
  }
  if (staleOverrides.length) {
    const shown = staleOverrides.slice(0, 5).join('、')
    warnings.push(`已忽略 ${staleOverrides.length} 条指向已不存在字段的覆盖（${shown}${staleOverrides.length > 5 ? ' 等' : ''}）：多为上次编制的字段快照残留，本次编制完成后字段清单会自动刷新`)
  }
  if (!fields.size)
    check(result, 'NO_FIELDS', false, 'No supported fields found; explicit placeholders or supported blank fields are required')
  const contract: CompiledDocTemplate = { schemaVersion: DOC_SCHEMA_VERSION, engineVersion: DOC_ENGINE_VERSION, sourceHash: sha256(buffer), contractHash: '', fields: [...fields.values()], headings, warnings, banned: ['xxxx', 'XXXX', '202X年', '分班级写', '待填写', '请填写'] }
  contract.contractHash = hashContract(contract)
  result.contractHash = contract.contractHash
  result.warnings = [...warnings]
  check(result, 'COMPILE_COMPLETE', result.passed, `Compiled ${fields.size} fields against immutable template bytes`)
  return { contract, report: result }
}

/** Validate actual values, not headings or keyword occurrence counts. */
export function validateDocContent(contract: CompiledDocTemplate, content: DocContent, options: DocRenderOptions = {}): DocValidationReport {
  const preview = options.preview === true
  const result = report(contract)
  result.contentHash = sha256(stableJson(content))
  check(result, 'CONTRACT_HASH', contract.contractHash === hashContract(contract), 'Contract integrity hash matches')
  check(result, 'ENGINE_VERSION', contract.engineVersion === DOC_ENGINE_VERSION && contract.schemaVersion === DOC_SCHEMA_VERSION, 'Engine and schema versions are supported')
  if (!content || !content.fields || typeof content.fields !== 'object' || Array.isArray(content.fields)) {
    check(result, 'CONTENT_SHAPE', false, 'Content must contain a fields object')
    return result
  }
  const known = new Map(contract.fields.map(field => [field.key, field]))
  for (const key of Object.keys(content.fields)) {
    if (!known.has(key))
      check(result, 'UNKNOWN_FIELD', false, 'Unknown content field', key)
  }
  for (const field of contract.fields) {
    const value = content.fields[field.key]
    const empty = value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0)
    if (field.policy === 'manual') {
      check(result, 'MANUAL_EMPTY', empty, 'Manual fields must not receive generated content', field.key)
      continue
    }
    if (field.policy === 'required' && empty) {
      result.missingFields.push(field.key)
      check(result, 'REQUIRED_FIELD', false, 'Required field is empty', field.key)
      continue
    }
    if (empty) {
      check(result, 'OPTIONAL_EMPTY', true, 'Optional field will be cleared', field.key)
      continue
    }
    if (field.kind === 'tick') {
      if (typeof value !== 'string') {
        check(result, 'TICK_VALUE', false, 'Tick values must be boolean-like strings', field.key)
        continue
      }
      check(result, 'TICK_VALUE', TICK_TRUE.test(value.trim()) || TICK_FALSE.test(value.trim()), 'Tick value must be true/false/1/0/是/否/勾选/不勾选 or a checked box', field.key)
      continue
    }
    if (field.kind !== 'table_row') {
      if (typeof value !== 'string') {
        check(result, 'FIELD_TYPE', false, 'Text and section values must be strings', field.key)
        continue
      }
      check(result, 'FIELD_TEXT', value.length <= 200000 && !hasUnsafeXmlChar(value, preview), 'Text is bounded, XML-safe and contains no unfilled placeholder', field.key)
      check(result, 'HINT_ONLY', !/^(?:[（(]\s*(?:填写|留白|示例|说明|可选|请填)[^）)]*[）)]|[x＊*＿_—-]{2,}|#{1,6}\s+[^\n]+)$/i.test(value.trim()), 'A bare template hint or Markdown heading is not a field value', field.key)
      if (field.targets.some(target => ['text', 'tick', 'part_replace'].includes(target.type)) && /[\r\n]/.test(value))
        check(result, 'INLINE_MULTILINE_UNSUPPORTED', false, 'Inline placeholders cannot contain newlines; use a cell or section field for multi-paragraph text', field.key)
    }
    else {
      if (!Array.isArray(value)) {
        check(result, 'ROW_TYPE', false, 'Dynamic table content must be an array of row objects', field.key)
        continue
      }
      check(result, 'ROW_LIMIT', value.length <= 1000, 'Dynamic table contains at most 1000 rows', field.key)
      if (value.length > 1000)
        continue
      const columns = field.columns ?? []
      const allowed = new Set(columns.map(column => column.key))
      value.forEach((row, index) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          check(result, 'ROW_SHAPE', false, `Row ${index + 1} must be an object`, field.key)
          return
        }
        for (const key of Object.keys(row)) {
          if (!allowed.has(key))
            check(result, 'UNKNOWN_COLUMN', false, `Row ${index + 1} has unknown column ${key}`, field.key)
        }
        for (const column of columns) {
          const cell = row[column.key]
          if (cell !== undefined && typeof cell !== 'string')
            check(result, 'COLUMN_TYPE', false, `Row ${index + 1} column ${column.key} must be text`, field.key)
          else if (column.required && !cell?.trim())
            check(result, 'REQUIRED_COLUMN', false, `Row ${index + 1} column ${column.key} is empty`, field.key)
          else if (cell && (cell.length > 50000 || hasUnsafeXmlChar(cell, preview)))
            check(result, 'COLUMN_TEXT', false, `Row ${index + 1} column ${column.key} contains invalid content`, field.key)
        }
      })
    }
  }
  const selectedTicks = new Map<string, number>()
  for (const field of contract.fields) {
    if (field.kind !== 'tick' || !field.group)
      continue
    const value = content.fields[field.key]
    if (typeof value === 'string' && TICK_TRUE.test(value.trim()))
      selectedTicks.set(field.group, (selectedTicks.get(field.group) ?? 0) + 1)
  }
  for (const [group, count] of selectedTicks)
    check(result, 'TICK_GROUP_MULTIPLE', count <= 1, `Tick group ${group} selects at most one option`)
  result.warnings = [...contract.warnings]
  return result
}

function replaceAcrossRuns(paragraph: Element, find: string, value: string): number {
  const nodes = descendants(paragraph, 't')
  const text = nodes.map(node => node.textContent ?? '').join('')
  const ranges: { start: number, end: number }[] = []
  let cursor = 0
  let next = text.indexOf(find, cursor)
  while (next >= 0) {
    ranges.push({ start: next, end: next + find.length })
    cursor = next + find.length
    next = text.indexOf(find, cursor)
  }
  cursor = 0
  const located = nodes.map((node) => {
    const start = cursor
    cursor += (node.textContent ?? '').length
    return { node, start, end: cursor }
  })
  // Work right-to-left so offsets in original text remain valid, including repeated tokens.
  for (const range of ranges.reverse()) {
    const touched = located.filter(item => item.end > range.start && item.start < range.end)
    if (!touched.length)
      continue
    touched.forEach((item, index) => {
      const original = item.node.textContent ?? ''
      const start = Math.max(0, range.start - item.start)
      const end = Math.min(original.length, range.end - item.start)
      setText(item.node, original.slice(0, start) + (index === 0 ? value : '') + original.slice(end))
    })
  }
  return ranges.length
}
function textValue(value: string | DocRow[] | undefined): string {
  return typeof value === 'string' ? value : ''
}
function clearText(node: Node): void {
  for (const text of descendants(node, 't'))
    setText(text, '')
}
/** 居中/右对齐的段落（标题、题注、落款等）不适合作为正文样式样本。 */
const UNSAFE_ALIGN = new Set(['center', 'right', 'end', 'distribute', 'thaiDistribute'])
function unsafeAlign(node: Element): boolean {
  return UNSAFE_ALIGN.has(attr(first(first(node, 'pPr') ?? node, 'jc'), 'val'))
}
function paragraphStyle(document: Document, anchor: Element): Element | undefined {
  return paragraphs(document).find((paragraph) => {
    if (parentIs(paragraph, 'tc') || headingLevel(paragraph) || textOf(paragraph).trim().length < 12)
      return false
    // 居中/右对齐的段落多半是标题或落款，作为正文样式样本会让整段正文错位。
    if (unsafeAlign(paragraph))
      return false
    const props = descendants(paragraph, 'rPr')
    return !props.some(prop => children(prop, 'b').some(b => !['0', 'false', 'off'].includes(attr(b, 'val'))))
      && !props.some(prop => attr(first(prop, 'rFonts'), 'eastAsia') === '黑体')
  }) ?? anchor
}
/**
 * 取占位符花括号内文字的 run。花括号本身常带高亮、加粗或不同字体，
 * 生成正文时应沿用内部文字（也就是字段名）的字符格式。
 */
function placeholderTextRun(paragraph: Element): Element | undefined {
  const text = textOf(paragraph)
  const start = text.indexOf('{{')
  if (start < 0)
    return undefined
  const offset = text.slice(start + 2).search(/\S/)
  if (offset < 0)
    return undefined
  const target = start + 2 + offset
  let cursor = 0
  for (const run of descendants(paragraph, 'r')) {
    const length = children(run, 't').map(node => node.textContent ?? '').join('').length
    if (target < cursor + length)
      return run
    cursor += length
  }
  return undefined
}
/** 仅当花括号内文字的 run 自带字符格式时才采用，否则回退到段落首个 run。 */
function placeholderRunStyle(paragraph: Element | undefined): Element | undefined {
  const run = paragraph && placeholderTextRun(paragraph)
  return run && first(run, 'rPr') ? run : undefined
}
interface ParagraphStyleOptions {
  /** 生成的是正文散文：不继承编号与大纲身份，也不沿用加粗与高亮。 */
  prose?: boolean
  /** 样式来源是标题段落：额外剔除标题样式名与居中/右对齐。 */
  fromHeading?: boolean
  /** 指定字符格式来源的 run（花括号内文字）。 */
  runStyle?: Element
}
function makeParagraph(document: Document, value: string, style?: Element, options: ParagraphStyleOptions = {}): Element {
  const { prose = false, fromHeading = false, runStyle } = options
  const paragraph = createW(document, 'p')
  const pPr = style && first(style, 'pPr')
  if (pPr) {
    const copy = pPr.cloneNode(true) as Element
    // 段落样式（pStyle、缩进、对齐、字体）是作者对正文的意图，照抄；
    // 分节、分页、编号与标题大纲身份属于块结构，复制会改变版面，按需剔除。
    for (const child of children(copy)) {
      if (['sectPr', 'pageBreakBefore'].includes(child.localName)) {
        copy.removeChild(child)
        continue
      }
      if (child.localName === 'pStyle') {
        if (fromHeading || /^(?:Heading|标题)\s*[1-6]$/i.test(attr(child, 'val')))
          copy.removeChild(child)
        continue
      }
      if (prose && ['numPr', 'outlineLvl'].includes(child.localName)) {
        copy.removeChild(child)
        continue
      }
      if (fromHeading && child.localName === 'jc' && UNSAFE_ALIGN.has(attr(child, 'val')))
        copy.removeChild(child)
    }
    paragraph.appendChild(copy)
  }
  const run = createW(document, 'r')
  // 花括号内文字的 run 优先，其次才是段落里的第一个 run。
  const rPr = (runStyle ? first(runStyle, 'rPr') : undefined) ?? (style && descendants(style, 'rPr')[0])
  if (rPr) {
    const copy = rPr.cloneNode(true) as Element
    if (prose) {
      // 高亮与底纹是模板占位标记，不能带进正式正文。
      for (const child of children(copy)) {
        if (['b', 'bCs', 'highlight', 'shd'].includes(child.localName))
          copy.removeChild(child)
      }
    }
    run.appendChild(copy)
  }
  const t = createW(document, 't')
  setText(t, value)
  run.appendChild(t)
  paragraph.appendChild(run)
  return paragraph
}
function writeCell(document: Document, cell: Element, value: string): void {
  if (complexCell(cell))
    throw new DocEngineError('COMPLEX_CELL: refusing destructive writes to complex cell')
  const style = children(cell, 'p')[0]
  const prototype = style ? style.cloneNode(true) as Element : undefined
  for (const child of children(cell)) {
    if (child.namespaceURI !== W_NS || child.localName !== 'tcPr')
      cell.removeChild(child)
  }
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  for (const line of lines) cell.appendChild(makeParagraph(document, line, prototype))
}
function cellLayout(cell: Element): string {
  return canonical(first(cell, 'tcPr') ?? cell.ownerDocument.createElement('empty'))
}
function rowLayout(row: Element): string {
  return stableJson([canonical(first(row, 'trPr') ?? row.ownerDocument.createElement('empty')), rowCells(row).map(item => [item.col, item.span, cellLayout(item.cell)])])
}

type Masks = Map<Node, { kind: 'cell' | 'row' | 'skip', id: string }>
function protectedTree(node: Node, masks: Masks, texts: Set<Node>, inheritedTextMask = false): string {
  const mask = masks.get(node)
  if (mask?.kind === 'skip')
    return ''
  if (mask?.kind === 'cell')
    return stableJson(['cell', mask.id, cellLayout(node as Element)])
  if (mask?.kind === 'row')
    return stableJson(['row', mask.id, rowLayout(node as Element)])
  const hideText = inheritedTextMask || texts.has(node)
  const element = node as Element
  if (hideText && node.nodeType === 1 && element.namespaceURI === W_NS && element.localName === 't')
    return 'allowed-text'
  if (node.nodeType === 3 || node.nodeType === 4)
    return JSON.stringify(node.nodeValue ?? '')
  if (node.nodeType !== 1 && node.nodeType !== 9)
    return ''
  const attributes = node.nodeType === 1
    ? Array.from(element.attributes)
        .filter(a => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/' && !(hideText && a.namespaceURI === XML_NS && a.localName === 'space'))
        .map(a => [`${a.namespaceURI ?? ''}:${a.localName}`, a.value])
        .sort((a, b) => a[0].localeCompare(b[0]))
    : []
  return `${stableJson([node.nodeType === 9 ? 'document' : `${element.namespaceURI ?? ''}:${element.localName}`, attributes])}{${Array.from(node.childNodes).map(child => protectedTree(child, masks, texts, hideText)).filter(Boolean).join('')}}`
}

/** Render with the immutable precompiled mapping; throws instead of returning an unvalidated deliverable. */
export function renderDocx(buffer: Buffer, contract: CompiledDocTemplate, content: DocContent, options: DocRenderOptions = {}): { buffer: Buffer, report: DocValidationReport, contentHash: string } {
  const preview = options.preview === true
  const result = validateDocContent(contract, content, options)
  check(result, 'SOURCE_HASH', sha256(buffer) === contract.sourceHash, 'Source bytes match the compiled template')
  if (!result.passed)
    throw new DocEngineError('Document content or template contract failed validation', result)
  const entries = readPackage(buffer)
  assertSafeXmlParts(entries)
  const docs = new Map(wordParts(entries).map(part => [part, parseXml(entries.get(part)!)]))
  for (const [part, document] of docs) {
    if (descendants(document, 'tbl').some(table => parentIs(table, 'tbl')) || descendants(document, 'altChunk').length || descendants(document, 'ins').length || descendants(document, 'del').length)
      check(result, 'UNSUPPORTED_STRUCTURE', false, `Unsupported nested table, external chunk or tracked change in ${part}`)
  }
  interface Operation { field: DocField, target: DocTarget, document: Document, node: Element, rows?: Element[], style?: Element, runStyle?: Element, body?: Element[], removable?: Element[], stripStyle?: boolean }
  const operations: Operation[] = []
  const masks = new Map<string, Masks>()
  const textMasks = new Map<string, Set<Node>>()
  for (const part of docs.keys()) {
    masks.set(part, new Map())
    textMasks.set(part, new Set())
  }
  const occupiedCells = new Set<Element>()
  for (const field of contract.fields) {
    if (!field.targets.length) {
      check(result, 'NO_TARGET', false, 'Field has no target', field.key)
      continue
    }
    for (const target of field.targets) {
      const document = docs.get(target.part)
      if (!document) {
        check(result, 'TARGET_PART', false, 'Target part is not a supported document part', field.key)
        continue
      }
      const paragraphsBefore = paragraphs(document)
      const id = `${field.key}:${operations.length}`
      if (target.type === 'text' || target.type === 'part_replace') {
        const node = paragraphsBefore[target.paragraphIndex!]
        if (!node || excludedParagraphs(document).has(node) || !target.find || textTargetMissing(node, target.find)) {
          check(result, 'TEXT_TARGET', false, 'Text target is missing or lies inside a field/TOC', field.key)
          continue
        }
        let ancestor = node.parentNode
        let invalidMerge = false
        while (ancestor) {
          if (ancestor.nodeType === 1 && (ancestor as Element).namespaceURI === W_NS && (ancestor as Element).localName === 'tc') {
            invalidMerge = continuation(ancestor as Element)
            break
          }
          ancestor = ancestor.parentNode
        }
        if (invalidMerge) {
          check(result, 'VMERGE_CONTINUATION', false, 'Text target lies in a vertical merge continuation', field.key)
          continue
        }
        textMasks.get(target.part)!.add(node)
        operations.push({ field, target, document, node })
      }
      else if (target.type === 'cell') {
        const node = locateCell(document, target)
        if (occupiedCells.has(node)) {
          check(result, 'TARGET_OVERLAP', false, 'Multiple inferred fields write the same cell', field.key)
          continue
        }
        occupiedCells.add(node)
        masks.get(target.part)!.set(node, { kind: 'cell', id })
        operations.push({ field, target, document, node })
      }
      else if (target.type === 'tick') {
        const node = paragraphsBefore[target.paragraphIndex!]
        if (!node || excludedParagraphs(document).has(node) || !target.find || textTargetMissing(node, target.find)) {
          check(result, 'TICK_TARGET', false, 'Tick target is missing or lies inside a field/TOC', field.key)
          continue
        }
        textMasks.get(target.part)!.add(node)
        operations.push({ field, target, document, node })
      }
      else if (target.type === 'cell_append') {
        const node = locateCell(document, target)
        if (occupiedCells.has(node)) {
          check(result, 'TARGET_OVERLAP', false, 'Multiple inferred fields write the same cell', field.key)
          continue
        }
        occupiedCells.add(node)
        masks.get(target.part)!.set(node, { kind: 'cell', id })
        operations.push({ field, target, document, node, style: children(node, 'p')[0] })
      }
      else if (target.type === 'cell_para_after') {
        const node = locateCell(document, target)
        if (occupiedCells.has(node)) {
          check(result, 'TARGET_OVERLAP', false, 'Multiple inferred fields write the same cell', field.key)
          continue
        }
        occupiedCells.add(node)
        const cellParagraphs = children(node, 'p')
        const anchor = cellParagraphs[target.cellParagraphIndex ?? 0]
        if (!anchor) {
          check(result, 'CELL_SECTION_TARGET', false, 'Cell paragraph anchor is missing', field.key)
          continue
        }
        const body = cellParagraphs.slice((target.cellParagraphIndex ?? 0) + 1)
        for (const paragraph of body)
          textMasks.get(target.part)!.add(paragraph)
        const own = body[0]
        operations.push({ field, target, document, node: anchor, body, style: (own ?? anchor).cloneNode(true) as Element, runStyle: own ? placeholderRunStyle(own) : undefined })
      }
      else if (target.type === 'section') {
        const node = paragraphsBefore[target.paragraphIndex!]
        if (!node || textOf(node).trim() !== target.anchor || excludedParagraphs(document).has(node) || parentIs(node, 'tc')) {
          check(result, 'SECTION_TARGET', false, 'Section anchor is missing or ambiguous', field.key)
          continue
        }
        const body = sectionBody(node)
        // 整段替换：正文段落连同空行一起移除；含分节符或图片的段落只清空文字，保留版面结构。
        const removable = body.filter(paragraph => !descendants(paragraph, 'sectPr').length
          && !descendants(paragraph, 'drawing').length && !descendants(paragraph, 'pict').length)
        for (const paragraph of body) {
          if (removable.includes(paragraph))
            masks.get(target.part)!.set(paragraph, { kind: 'skip', id: field.key })
          else
            textMasks.get(target.part)!.add(paragraph)
        }
        // 正文沿用将被替换的那一段（缩进、对齐、字体），每节各用各的样式；
        // 该节没有正文段落时才回退到文档正文样本，回退到标题时要剔除标题格式。
        const own = body[0]
        const source = own ?? paragraphStyle(document, node) ?? node
        operations.push({ field, target, document, node, body, removable, style: source.cloneNode(true) as Element, stripStyle: !own && source === node, runStyle: own ? placeholderRunStyle(own) : undefined })
      }
      else if (target.type === 'row_loop') {
        const table = tables(document)[target.tableIndex!]
        const rows = table && children(table, 'tr').slice(target.templateRowIndex!, target.endRowIndex ?? target.templateRowIndex! + 1)
        if (!rows?.length || rows.some(row => rowCells(row).some(item => continuation(item.cell) || complexCell(item.cell)))) {
          check(result, 'ROW_TARGET', false, 'Dynamic row target is invalid', field.key)
          continue
        }
        rows.forEach((row, index) => masks.get(target.part)!.set(row, { kind: index ? 'skip' : 'row', id }))
        operations.push({ field, target, document, node: rows[0], rows })
      }
      else {
        check(result, 'TARGET_TYPE', false, 'Unsupported write target', field.key)
      }
    }
  }
  // Reject overlaps between explicit text/tick fields and broad cell/row replacement targets.
  for (const operation of operations) {
    if (['text', 'tick', 'part_replace'].includes(operation.target.type)) {
      let ancestor = operation.node.parentNode
      while (ancestor) {
        if (masks.get(operation.target.part)!.has(ancestor))
          check(result, 'TARGET_OVERLAP', false, 'Text target overlaps a cell or dynamic table write', operation.field.key)
        ancestor = ancestor.parentNode
      }
    }
  }
  // 章节/单元格正文写入会先清空原段落：同一段落不能再有内联字段写入，否则写入结果必然被覆盖。
  const inlineNodes = new Set(operations.filter(operation => operation.target.type === 'text' || operation.target.type === 'tick').map(operation => operation.node))
  for (const operation of operations) {
    if (operation.body?.some(paragraph => inlineNodes.has(paragraph)))
      check(result, 'SECTION_TEXT_OVERLAP', false, 'Section prose would clear a paragraph already written by an inline field', operation.field.key)
  }
  if (!result.passed)
    throw new DocEngineError('Template targets failed validation', result)
  const before = new Map([...docs].map(([part, document]) => [part, protectedTree(document, masks.get(part)!, textMasks.get(part)!)]))
  const expected: { field: string, read: () => string, value: string }[] = []
  const textExpected = new Map<Element, { field: string, value: string }>()
  // Tick groups are mutually exclusive: an explicitly selected option turns the
  // other options in the same group off, even when the template pre-checked them.
  const tickSelections = new Map<string, string>()
  for (const field of contract.fields) {
    if (field.kind !== 'tick' || !field.group)
      continue
    const value = content.fields[field.key]
    if (typeof value === 'string' && TICK_TRUE.test(value.trim()))
      tickSelections.set(field.group, field.key)
  }
  for (const operation of operations) {
    const { field, target, document, node } = operation
    const raw = field.policy === 'manual' ? '' : content.fields[field.key]
    if (target.type === 'text' || target.type === 'part_replace') {
      const value = textValue(raw)
      const textBefore = textExpected.get(node)?.value ?? textOf(node)
      const count = replaceAcrossRuns(node, target.find!, value)
      check(result, 'TEXT_WRITE', count > 0, 'Declared text occurrences were replaced without flattening runs', field.key)
      textExpected.set(node, { field: field.key, value: textBefore.split(target.find!).join(value) })
    }
    else if (target.type === 'tick') {
      const group = field.group
      const selected = group && tickSelections.has(group)
        ? tickSelections.get(group) === field.key
        : field.policy === 'manual'
          ? false
          : raw === undefined && field.fixedValue ? true : TICK_TRUE.test(textValue(raw).trim())
      const replacement = selected ? target.find!.replace('□', '☑') : target.find!.replace('☑', '□')
      const textBefore = textExpected.get(node)?.value ?? textOf(node)
      const count = replaceAcrossRuns(node, target.find!, replacement)
      check(result, 'TICK_WRITE', count > 0, 'Declared tick target was replaced', field.key)
      textExpected.set(node, { field: field.key, value: textBefore.split(target.find!).join(replacement) })
    }
    else if (target.type === 'cell_append') {
      const value = field.policy === 'manual' ? '' : textValue(raw).replace(/\r\n?/g, '\n')
      const paragraphsInCell = children(node, 'p')
      const anchor = paragraphsInCell[0]
      const anchorText = anchor ? textOf(anchor) : ''
      paragraphsInCell.slice(1).forEach(paragraph => node.removeChild(paragraph))
      if (value) {
        for (const line of value.split('\n')) node.appendChild(makeParagraph(document, line, anchor))
      }
      const expectedText = [anchorText, ...(value ? value.split('\n') : [])].join('\n')
      expected.push({ field: field.key, read: () => children(node, 'p').map(textOf).join('\n'), value: expectedText })
      check(result, 'APPEND_ANCHOR_PRESERVED', (children(node, 'p')[0] ? textOf(children(node, 'p')[0]) : '') === anchorText, 'cell_append keeps the original label', field.key)
    }
    else if (target.type === 'cell') {
      const value = textValue(raw)
      writeCell(document, node, value)
      expected.push({ field: field.key, read: () => children(node, 'p').map(textOf).join('\n'), value: value.replace(/\r\n?/g, '\n') })
    }
    else if (target.type === 'section') {
      operation.body!.forEach(clearText)
      // 首尾空行不再生成空段落，否则正文末尾会多出一个回车。
      const value = textValue(raw).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '')
      const inserted: Element[] = []
      let previous = node
      if (value) {
        for (const line of value.split('\n')) {
          const paragraph = makeParagraph(document, line, operation.style, { prose: true, fromHeading: operation.stripStyle === true, runStyle: operation.runStyle })
          node.parentNode!.insertBefore(paragraph, previous.nextSibling)
          previous = paragraph
          masks.get(target.part)!.set(paragraph, { kind: 'skip', id: field.key })
          inserted.push(paragraph)
        }
      }
      // 整段替换：被清空的原正文段落连同空行一并移除（含分节符/图片的段落已在收集时排除）。
      operation.removable?.forEach(paragraph => paragraph.parentNode?.removeChild(paragraph))
      expected.push({ field: field.key, read: () => inserted.map(textOf).join('\n'), value })
      check(result, 'SECTION_CLEARED', operation.body!.every(paragraph => !textOf(paragraph)), 'Original section instructions/manual text were cleared', field.key)
    }
    else if (target.type === 'cell_para_after') {
      operation.body!.forEach(clearText)
      const value = field.policy === 'manual' ? '' : textValue(raw).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '')
      const inserted: Element[] = []
      let previous = node
      if (value) {
        for (const line of value.split('\n')) {
          const paragraph = makeParagraph(document, line, operation.style, { prose: true, runStyle: operation.runStyle })
          node.parentNode!.insertBefore(paragraph, previous.nextSibling)
          previous = paragraph
          masks.get(target.part)!.set(paragraph, { kind: 'skip', id: field.key })
          inserted.push(paragraph)
        }
      }
      expected.push({ field: field.key, read: () => inserted.map(textOf).join('\n'), value })
      check(result, 'CELL_SECTION_CLEARED', operation.body!.every(paragraph => !textOf(paragraph)), 'Original cell instructions were cleared', field.key)
    }
    else if (target.type === 'row_loop') {
      const rows = field.policy === 'manual' ? [] : (Array.isArray(raw) ? raw : [])
      const columns = target.columns ?? field.columns ?? []
      const clones: Element[] = []
      const parent = node.parentNode!
      const layout = rowLayout(node)
      // Keep a blank styled row when optional/manual content is absent, never the original sample values.
      const values: DocRow[] = rows.length ? rows : [{}]
      for (const value of values) {
        const clone = node.cloneNode(true) as Element
        for (const column of columns) {
          const item = rowCells(clone).find(item => column.colIndex >= item.col && column.colIndex < item.col + item.span)
          if (!item)
            throw new DocEngineError('ROW_COLUMN: declared dynamic column is out of bounds', result)
          writeCell(document, item.cell, value[column.key] ?? '')
        }
        check(result, 'ROW_LAYOUT', rowLayout(clone) === layout, 'Dynamic row preserves sample row/cell properties', field.key)
        parent.insertBefore(clone, node)
        clones.push(clone)
      }
      const oldMask = masks.get(target.part)!.get(node)!
      clones.forEach((clone, index) => masks.get(target.part)!.set(clone, { kind: index ? 'skip' : 'row', id: oldMask.id }))
      operation.rows!.forEach(row => parent.removeChild(row))
      values.forEach((value, index) => columns.forEach((column) => {
        const item = rowCells(clones[index]).find(item => item.col === column.colIndex)!
        expected.push({ field: field.key, read: () => children(item.cell, 'p').map(textOf).join('\n'), value: (value[column.key] ?? '').replace(/\r\n?/g, '\n') })
      }))
      check(result, 'ROW_COUNT', clones.length === Math.max(rows.length, 1), 'Expected dynamic row count matches', field.key)
    }
  }
  // A paragraph can contain several fields: verify the independently computed final string.
  for (const [node, item] of textExpected) expected.push({ field: item.field, read: () => textOf(node), value: item.value })
  for (const item of expected) check(result, 'VALUE_MATCH', item.read() === item.value, 'Rendered value matches the normalized input', item.field)
  const modified = new Set(operations.map(operation => operation.target.part))
  for (const [part, document] of docs) {
    const structureIntact = before.get(part) === protectedTree(document, masks.get(part)!, textMasks.get(part)!)
    check(result, 'PROTECTED_STRUCTURE', structureIntact, `Protected structure and formatting remain unchanged: ${part}`)
    check(result, 'PART_STRUCTURE', structureIntact, `Package part structure hash matches the template: ${part}`)
    check(result, 'FORMAT_PROFILE', structureIntact, `Run/paragraph formatting profile matches the template: ${part}`)
    const excluded = excludedParagraphs(document)
    // 试渲染标记属于预期的替换结果，检查前先剔除；空占位符 {{}}/{{ }} 是模板里的普通文字，
    // 同样不参与残留判断；其余占位符残留照常判失败。
    const stripPreviewMarkers = (value: string) => {
      const stripped = preview ? value.split(DOC_PREVIEW_MARKER).join('') : value
      return stripped.replace(/\{\{\s*\}\}/g, '')
    }
    const visibleParagraphs = paragraphs(document)
      .filter(paragraph => !excluded.has(paragraph))
      .map(paragraph => blankFieldText(textOf(paragraph), fieldTextRanges(paragraph)))
    // 逐段判断：相邻两段的孤立 {{ 与 }} 在拼接后会被误判成一对占位符。
    check(result, 'PLACEHOLDER_RESIDUE', visibleParagraphs.every(text => !/\{\{[^{}]+\}\}/.test(stripPreviewMarkers(text))), `No unfilled visible placeholders: ${part}`)
    const visible = visibleParagraphs.join('\n')
    // Only declared write targets are the engine's responsibility. Un-parameterized
    // sample text is reported as a warning, not a hard failure: the template author
    // must decide whether it is a field, a fixed example or should be deleted.
    const targeted = new Set<Node>()
    for (const node of textMasks.get(part) ?? []) targeted.add(node)
    for (const node of masks.get(part)?.keys() ?? []) {
      for (const paragraph of descendants(node, 'p')) targeted.add(paragraph)
    }
    const targetedText = paragraphs(document)
      .filter(paragraph => !excluded.has(paragraph) && targeted.has(paragraph))
      .map(paragraph => blankFieldText(textOf(paragraph), fieldTextRanges(paragraph)))
      .join('\n')
    check(result, 'BANNED_PLACEHOLDER', !BANNED.test(stripPreviewMarkers(targetedText)), `No template placeholder words remain in field targets: ${part}`)
    if (part !== 'word/document.xml')
      check(result, 'HEADER_PLACEHOLDER', !/\{\{|x{4,}/i.test(stripPreviewMarkers(targetedText)), `No header/footer placeholders remain in field targets: ${part}`)
    const residualWords = [...new Set(stripPreviewMarkers(visible).match(new RegExp(BANNED.source, 'g')) ?? [])]
    if (residualWords.length)
      result.warnings.push(`未参数化的模板占位词「${residualWords.slice(0, 5).join('、')}」仍保留在 ${part}；请改为字段或删除示例，否则生成文档会原样保留`)
    if (modified.has(part))
      entries.set(part, serializeXml(document))
  }
  if (!result.passed)
    throw new DocEngineError('Rendered document failed static OOXML validation', result)
  const output = writePackage(entries)
  const verified = readPackage(output)
  const source = readPackage(buffer)
  check(result, 'PACKAGE_PARTS', stableJson([...verified.keys()].sort()) === stableJson([...source.keys()].sort()), 'Package part names are unchanged')
  check(result, 'UNMODIFIED_PARTS', [...source].every(([part, bytes]) => modified.has(part) || verified.get(part)?.equals(bytes)), 'All non-modified package parts preserve their exact original content')
  assertSafeXmlParts(verified)
  for (const part of modified) check(result, 'SERIALIZATION_ROUNDTRIP', canonical(docs.get(part)!) === canonical(parseXml(verified.get(part)!)), `Serialized XML preserves the audited tree: ${part}`)
  result.outputHash = sha256(output)
  if (!result.passed)
    throw new DocEngineError('Output package integrity failed', result)
  return { buffer: output, report: result, contentHash: result.contentHash! }
}
