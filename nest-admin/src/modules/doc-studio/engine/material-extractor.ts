import type { DocExtraction, DocExtractionBlock } from './doc-engine.types'
import { createRequire } from 'node:module'
import { dirname, extname, posix } from 'node:path'
import { assertSafeXmlParts, descendants, parseXml, readPackage, textOf, wordParts } from './ooxml'

const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const MAX_TEXT = 8 * 1024 * 1024
const MAX_BLOCKS = 20000
const PDF_PAGE_LIMIT = 300

interface PdfTextItem { str?: string, transform?: number[], hasEOL?: boolean }
interface PdfPage {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>
  cleanup?: () => void
}
interface PdfDocument { numPages: number, getPage: (pageNumber: number) => Promise<PdfPage> }
interface PdfLoadingTask { promise: Promise<PdfDocument>, destroy: () => Promise<void> }
interface PdfLibrary { getDocument: (options: Record<string, unknown>) => PdfLoadingTask }

function unsupported(message: string): DocExtraction {
  return { status: 'unsupported', text: '', blocks: [], warnings: [message] }
}

/**
 * pdfjs resolves CMaps and standard fonts relative to the package assets; predefined CJK
 * encodings such as UniGB-UCS2-H need them, otherwise every glyph decodes to an empty string.
 */
function pdfAssetRoot() {
  const packageJson = createRequire(__filename).resolve('pdfjs-dist/package.json')
  return dirname(packageJson).replace(/\\/g, '/')
}

async function extractPdf(
  buffer: Buffer,
  add: (locator: string, text: string) => void,
  warnings: string[],
) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as PdfLibrary
  const assets = pdfAssetRoot()
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: `${assets}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}/standard_fonts/`,
    isEvalSupported: false,
    verbosity: 0,
  })
  let document: PdfDocument
  try {
    document = await task.promise
  }
  catch (error) {
    await task.destroy().catch(() => undefined)
    throw error
  }
  try {
    if (document.numPages > PDF_PAGE_LIMIT)
      throw new Error(`PDF_LIMIT: PDF exceeds ${PDF_PAGE_LIMIT} pages; split the material before extraction`)
    const undecoded: number[] = []
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      let text = ''
      let previousY: number | undefined
      let items = 0
      let blanks = 0
      for (const item of content.items) {
        if (typeof item.str !== 'string')
          continue
        items++
        if (!item.str.trim())
          blanks++
        const y = item.transform?.[5]
        if (previousY !== undefined && y !== undefined && y !== previousY)
          text += '\n'
        text += item.str
        if (item.hasEOL)
          text += '\n'
        previousY = y
        if (text.length > MAX_TEXT)
          throw new Error('EXTRACTION_LIMIT: PDF page text exceeds budget')
      }
      // A page that yields operators but almost no decodable characters lost its text mapping.
      if (items >= 10 && blanks / items >= 0.5)
        undecoded.push(pageNumber)
      add(`page:${pageNumber}`, text)
      page.cleanup?.()
    }
    if (undecoded.length)
      warnings.push(`PDF_TEXT_PARTIAL: pages ${undecoded.join(', ')} contain text that could not be decoded to Unicode (missing font CMap/ToUnicode); part of the text may be missing.`)
  }
  finally {
    await task.destroy().catch(() => undefined)
  }
}

/** Pure extraction. Never executes Office macros, formulas, scripts or an external converter. */
export async function extractMaterial(buffer: Buffer, fileName: string): Promise<DocExtraction> {
  const extension = extname(fileName).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.tif', '.tiff', '.bmp'].includes(extension))
    return unsupported('OCR_REQUIRED: image materials require an OCR service; no text has been inferred.')
  if (['.doc', '.xls', '.ppt'].includes(extension))
    return unsupported('LEGACY_OFFICE_UNSUPPORTED: convert legacy binary Office files to docx/xlsx/pptx before extraction.')
  if (!['.txt', '.md', '.markdown', '.csv', '.docx', '.pptx', '.xlsx', '.pdf'].includes(extension))
    return unsupported(`UNSUPPORTED_FORMAT: ${extension || '(missing extension)'}`)
  if (!buffer.length || buffer.length > 100 * 1024 * 1024)
    return { status: 'failed', text: '', blocks: [], warnings: ['INPUT_LIMIT: material is empty or exceeds 100 MiB.'] }
  const blocks: DocExtractionBlock[] = []
  const warnings: string[] = []
  let characters = 0
  const add = (locator: string, text: string) => {
    if (!text.trim())
      return
    characters += text.length
    if (characters > MAX_TEXT || blocks.length >= MAX_BLOCKS)
      throw new Error('EXTRACTION_LIMIT: extracted text exceeds the bounded text/block budget')
    blocks.push({ locator, text })
  }
  try {
    if (['.txt', '.md', '.markdown', '.csv'].includes(extension)) {
      if (buffer.length > MAX_TEXT)
        throw new Error('EXTRACTION_LIMIT: text material exceeds 8 MiB')
      const utf16 = buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE
      const text = (utf16 ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf8')).replace(/^\uFEFF/, '')
      if (text.includes('\uFFFD'))
        warnings.push('ENCODING: invalid UTF-8 sequences were replaced; verify the source encoding.')
      text.split(/\r?\n/).forEach((line, index) => add(`line:${index + 1}`, line))
    }
    else if (extension === '.pdf') {
      if (buffer.length > 30 * 1024 * 1024)
        throw new Error('PDF_LIMIT: PDF extraction is limited to 30 MiB')
      if (!buffer.subarray(0, 1024).includes('%PDF-'))
        throw new Error('PDF_FORMAT: missing PDF header')
      await extractPdf(buffer, add, warnings)
      if (!blocks.length)
        warnings.push('OCR_REQUIRED: PDF has no extractable text; scanned pages require OCR. No content has been invented.')
    }
    else {
      const entries = readPackage(buffer)
      assertSafeXmlParts(entries)
      if (extension === '.docx') {
        for (const part of wordParts(entries)) {
          const document = parseXml(entries.get(part)!)
          descendants(document, 'p').forEach((paragraph, index) => add(`${part}:paragraph:${index + 1}`, textOf(paragraph)))
        }
      }
      else if (extension === '.pptx') {
        const slideNames = [...entries.keys()].filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(/slide(\d+)/.exec(a)![1]) - Number(/slide(\d+)/.exec(b)![1]))
        if (!slideNames.length)
          throw new Error('PPTX_FORMAT: no slide parts found')
        for (const part of slideNames) {
          const number = /slide(\d+)/.exec(part)![1]
          const document = parseXml(entries.get(part)!)
          add(`slide:${number}`, descendants(document, 'p', A_NS).map(paragraph => descendants(paragraph, 't', A_NS).map(node => node.textContent ?? '').join('')).join('\n'))
        }
        const notes = [...entries.keys()].filter(name => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name)).sort()
        for (const part of notes) add(`notes:${part}`, descendants(parseXml(entries.get(part)!), 't', A_NS).map(node => node.textContent ?? '').join('\n'))
        warnings.push('PPTX_SCOPE: extracts DrawingML text and notes; embedded images, charts and equations may require separate inspection.')
      }
      else {
        const workbook = entries.get('xl/workbook.xml')
        const relationships = entries.get('xl/_rels/workbook.xml.rels')
        if (!workbook || !relationships)
          throw new Error('XLSX_FORMAT: workbook or workbook relationships are missing')
        const strings = entries.has('xl/sharedStrings.xml')
          ? descendants(parseXml(entries.get('xl/sharedStrings.xml')!), 'si', S_NS).map(node => descendants(node, 't', S_NS).map(item => item.textContent ?? '').join(''))
          : []
        const rels = new Map(descendants(parseXml(relationships), 'Relationship', PACKAGE_REL_NS)
          .filter(node => node.getAttribute('TargetMode') !== 'External')
          .map(node => [node.getAttribute('Id'), node.getAttribute('Target')]))
        let count = 0
        for (const sheet of descendants(parseXml(workbook), 'sheet', S_NS)) {
          const target = rels.get(sheet.getAttributeNS(R_NS, 'id'))
          if (!target) {
            warnings.push(`XLSX_SHEET: no internal relationship for ${sheet.getAttribute('name')}`)
            continue
          }
          const path = target.startsWith('/') ? target.slice(1) : posix.normalize(`xl/${target}`)
          if (!path.startsWith('xl/') || path.includes('\\') || !entries.has(path))
            throw new Error('XLSX_RELATIONSHIP: unsafe or missing sheet part')
          const sheetName = sheet.getAttribute('name') ?? 'sheet'
          for (const row of descendants(parseXml(entries.get(path)!), 'row', S_NS)) {
            const values: string[] = []
            for (const cell of descendants(row, 'c', S_NS)) {
              if (++count > 200000)
                throw new Error('XLSX_LIMIT: workbook exceeds 200000 cells')
              const address = cell.getAttribute('r') ?? ''
              const letters = /^[A-Z]+/i.exec(address)?.[0] ?? ''
              let column = 0
              for (const letter of letters.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64
              if (column > 16384)
                throw new Error('XLSX_LIMIT: invalid column index')
              const value = descendants(cell, 'v', S_NS)[0]?.textContent ?? ''
              const kind = cell.getAttribute('t')
              let text = value
              if (kind === 's') {
                if (!/^\d+$/.test(value) || Number(value) >= strings.length)
                  throw new Error('XLSX_STRING: invalid shared string index')
                text = strings[Number(value)]
              }
              else if (kind === 'inlineStr') {
                text = descendants(cell, 't', S_NS).map(node => node.textContent ?? '').join('')
              }
              else if (kind === 'b') {
                text = value === '1' ? 'TRUE' : 'FALSE'
              }
              if (descendants(cell, 'f', S_NS).length && !value)
                warnings.push(`XLSX_FORMULA: ${sheetName}!${address} has no cached formula result; formulas are not evaluated.`)
              values[Math.max(0, column - 1)] = text
            }
            add(`sheet:${sheetName}:row:${row.getAttribute('r') ?? blocks.length + 1}`, Array.from({ length: values.length }, (_, index) => values[index] ?? '').join('\t'))
          }
        }
        warnings.push('XLSX_SCOPE: numbers/dates use stored values; formulas use cached results only. Macros and external links are never executed.')
      }
    }
    if (!blocks.length)
      return { status: 'failed', text: '', blocks: [], warnings: [...warnings, 'EMPTY_EXTRACTION: no usable text extracted.'] }
    return { status: 'ok', text: blocks.map(block => `[${block.locator}]\n${block.text}`).join('\n\n'), blocks, warnings }
  }
  catch (error) {
    return { status: 'failed', text: '', blocks: [], warnings: [...warnings, error instanceof Error ? error.message : String(error)] }
  }
}
