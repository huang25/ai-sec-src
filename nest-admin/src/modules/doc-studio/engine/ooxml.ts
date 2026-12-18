import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { zipSync } from 'fflate'

/** Narrow DOM interfaces keep the engine usable with Node-only TypeScript lib settings. */
export interface XmlNode {
  nodeType: number
  nodeValue: string | null
  textContent: string | null
  childNodes: ArrayLike<XmlNode>
  parentNode: XmlNode | null
  nextSibling: XmlNode | null
  ownerDocument: XmlDocument
  cloneNode: (deep?: boolean) => XmlNode
  appendChild: <T extends XmlNode>(child: T) => T
  removeChild: <T extends XmlNode>(child: T) => T
  insertBefore: <T extends XmlNode>(child: T, reference: XmlNode | null) => T
}
export interface XmlAttribute { namespaceURI: string | null, localName: string, value: string }
export interface XmlElement extends XmlNode {
  namespaceURI: string | null
  localName: string
  attributes: ArrayLike<XmlAttribute>
  getAttribute: (name: string) => string | null
  getAttributeNS: (namespace: string, local: string) => string | null
  setAttributeNS: (namespace: string, name: string, value: string) => void
}
export interface XmlDocument extends XmlNode {
  documentElement: XmlElement
  createElement: (name: string) => XmlElement
  createElementNS: (namespace: string, name: string) => XmlElement
  getElementsByTagName: (name: string) => ArrayLike<XmlElement>
}
type Document = XmlDocument
type Element = XmlElement
type Node = XmlNode

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const XML_NS = 'http://www.w3.org/XML/1998/namespace'
export const STATIC_SCOPE = 'Static OOXML structure, declared field writes and package integrity only; not a pixel-perfect Office layout guarantee. Arithmetic totals and factual accuracy are not checked.'
export const ZIP_LIMITS = { input: 100 * 1024 * 1024, entries: 2048, entry: 32 * 1024 * 1024, total: 128 * 1024 * 1024, ratio: 300 }

export function sha256(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function stableJson(value: unknown): string {
  const normalize = (item: unknown): unknown => Array.isArray(item)
    ? item.map(normalize)
    : item && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, normalize((item as Record<string, unknown>)[key])]))
      : item
  return JSON.stringify(normalize(value)) ?? 'null'
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})
function crc32(buffer: Buffer): number {
  let value = 0xFFFFFFFF
  for (const byte of buffer) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8)
  return (value ^ 0xFFFFFFFF) >>> 0
}

function hasUnsafePathChar(name: string): boolean {
  return /[\\:\u007F]/.test(name) || Array.from(name).some(char => char.charCodeAt(0) <= 0x1F)
}

/** Read a bounded classic ZIP. Validate the directory before inflating any bytes. */
export function readPackage(buffer: Buffer): Map<string, Buffer> {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > ZIP_LIMITS.input)
    throw new Error('ZIP_INPUT_LIMIT: invalid or oversized ZIP input')
  let end = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054B50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) {
      end = i
      break
    }
  }
  if (end < 0)
    throw new Error('ZIP_FORMAT: missing end of central directory')
  const count = buffer.readUInt16LE(end + 10)
  const directorySize = buffer.readUInt32LE(end + 12)
  const directoryOffset = buffer.readUInt32LE(end + 16)
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)
    || buffer.readUInt16LE(end + 8) !== count || count === 65535 || directorySize === 0xFFFFFFFF || directoryOffset === 0xFFFFFFFF) {
    throw new Error('ZIP_UNSUPPORTED: multi-disk and ZIP64 archives are not supported')
  }
  if (!count || count > ZIP_LIMITS.entries || directoryOffset + directorySize !== end)
    throw new Error('ZIP_DIRECTORY_LIMIT: invalid directory or too many entries')
  const plans: { name: string, start: number, end: number, compressed: number, size: number, method: number, crc: number }[] = []
  const names = new Set<string>()
  let offset = directoryOffset
  let total = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014B50)
      throw new Error('ZIP_FORMAT: invalid central entry')
    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const compressed = buffer.readUInt32LE(offset + 20)
    const size = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const local = buffer.readUInt32LE(offset + 42)
    if (offset + 46 + nameLength + extraLength + commentLength > end)
      throw new Error('ZIP_FORMAT: truncated directory entry')
    const rawName = buffer.subarray(offset + 46, offset + 46 + nameLength)
    const name = rawName.toString('utf8')
    const segments = name.replace(/\/$/, '').split('/')
    if (!name || name.includes('\uFFFD') || name.startsWith('/') || hasUnsafePathChar(name)
      || segments.some(part => !part || part === '.' || part === '..') || Buffer.byteLength(name) > 1024) {
      throw new Error('ZIP_PATH: unsafe ZIP entry name')
    }
    const normalized = name.toLowerCase().replace(/\/$/, '')
    if (names.has(normalized))
      throw new Error('ZIP_DUPLICATE: duplicate or case-colliding entry')
    names.add(normalized)
    const unixType = (buffer.readUInt32LE(offset + 38) >>> 16) & 0xF000
    if (unixType && unixType !== 0x8000 && unixType !== 0x4000)
      throw new Error('ZIP_PATH: links and special entries are forbidden')
    if (flags & 0x41 || ![0, 8].includes(method))
      throw new Error('ZIP_UNSUPPORTED: encrypted or unsupported compression')
    total += size
    if (size > ZIP_LIMITS.entry || total > ZIP_LIMITS.total || (size > 1024 * 1024 && size / Math.max(compressed, 1) > ZIP_LIMITS.ratio))
      throw new Error('ZIP_EXPANSION_LIMIT: archive exceeds decompression limits')
    if (local + 30 > directoryOffset || buffer.readUInt32LE(local) !== 0x04034B50)
      throw new Error('ZIP_FORMAT: invalid local header')
    const localNameLength = buffer.readUInt16LE(local + 26)
    const localExtraLength = buffer.readUInt16LE(local + 28)
    const dataStart = local + 30 + localNameLength + localExtraLength
    if (buffer.readUInt16LE(local + 6) !== flags || buffer.readUInt16LE(local + 8) !== method
      || !buffer.subarray(local + 30, local + 30 + localNameLength).equals(rawName)
      || dataStart + compressed > directoryOffset) {
      throw new Error('ZIP_FORMAT: inconsistent local entry')
    }
    if (plans.some(plan => local < plan.end && dataStart + compressed > plan.start))
      throw new Error('ZIP_FORMAT: overlapping entries')
    plans.push({ name, start: local, end: dataStart + compressed, compressed, size, method, crc: buffer.readUInt32LE(offset + 16) })
    offset += 46 + nameLength + extraLength + commentLength
  }
  if (offset !== end)
    throw new Error('ZIP_FORMAT: directory size mismatch')
  const result = new Map<string, Buffer>()
  for (const plan of plans) {
    const localNameLength = buffer.readUInt16LE(plan.start + 26)
    const localExtraLength = buffer.readUInt16LE(plan.start + 28)
    const start = plan.start + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(start, start + plan.compressed)
    let data: Buffer
    try {
      data = plan.method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: Math.min(plan.size + 1, ZIP_LIMITS.entry + 1) })
    }
    catch {
      throw new Error('ZIP_EXPANSION_LIMIT: invalid compressed data or expansion limit')
    }
    if (data.length !== plan.size || crc32(data) !== plan.crc)
      throw new Error('ZIP_INTEGRITY: size or CRC mismatch')
    result.set(plan.name, data)
  }
  return result
}

export function writePackage(entries: Map<string, Buffer>): Buffer {
  const files = Object.create(null) as Record<string, Uint8Array>
  for (const [name, data] of entries) files[name] = data
  return Buffer.from(zipSync(files, { level: 6 }))
}

export function parseXml(buffer: Buffer | string): Document {
  const text = typeof buffer === 'string' ? buffer : buffer.toString('utf8')
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text))
    throw new Error('XML_ENTITY: DTD and entity declarations are forbidden')
  if (text.includes('\u0000') || (typeof buffer !== 'string' && text.includes('\uFFFD')))
    throw new Error('XML_ENCODING: XML must be valid UTF-8')
  const issues: string[] = []
  const parser = new DOMParser({
    onError: (_level: string, message: string) => {
      issues.push(message)
    },
  })
  let document: Document
  try {
    document = parser.parseFromString(text, 'application/xml') as unknown as Document
  }
  catch {
    throw new Error('XML_PARSE: malformed XML')
  }
  if (issues.length || !document.documentElement || document.getElementsByTagName('parsererror').length)
    throw new Error(`XML_PARSE: malformed XML${issues.length ? ` (${issues[0].slice(0, 120)})` : ''}`)
  const pending: { node: Node, depth: number }[] = [{ node: document, depth: 0 }]
  let count = 0
  while (pending.length) {
    const { node, depth } = pending.pop()!
    if (++count > 500000 || depth > 80)
      throw new Error('XML_LIMIT: XML node count or depth exceeds the safe limit')
    for (const child of Array.from(node.childNodes ?? [])) {
      if (child.nodeType === 1)
        pending.push({ node: child, depth: depth + 1 })
    }
  }
  return document
}

export function serializeXml(document: Document): Buffer {
  return Buffer.from(new XMLSerializer().serializeToString(document as never), 'utf8')
}

export function children(node: Node, local?: string, ns = W_NS): Element[] {
  return Array.from(node.childNodes ?? []).filter((child): child is Element => child.nodeType === 1
    && (local === undefined || ((child as Element).namespaceURI === ns && (child as Element).localName === local)))
}
export function descendants(node: Node, local: string, ns = W_NS): Element[] {
  const result: Element[] = []
  for (const child of children(node)) {
    if (child.namespaceURI === ns && child.localName === local)
      result.push(child)
    result.push(...descendants(child, local, ns))
  }
  return result
}
export function first(node: Node, local: string, ns = W_NS): Element | undefined {
  return children(node, local, ns)[0]
}
export function attr(node: Element | undefined, name: string): string {
  return node?.getAttributeNS(W_NS, name) ?? ''
}
export function textOf(node: Node): string {
  return descendants(node, 't').map(element => element.textContent ?? '').join('')
}
export function createW(document: Document, local: string): Element {
  return document.createElementNS(W_NS, `w:${local}`)
}
export function setText(node: Element, text: string): void {
  node.textContent = text
  node.setAttributeNS(XML_NS, 'xml:space', 'preserve')
}

/** Namespace-independent canonical tree, used to compare protected OOXML subtrees. */
export function canonical(node: Node): string {
  if (node.nodeType === 3 || node.nodeType === 4)
    return JSON.stringify(node.nodeValue ?? '')
  if (node.nodeType !== 1 && node.nodeType !== 9)
    return ''
  const element = node as Element
  const attributes = node.nodeType === 1
    ? Array.from(element.attributes).filter(a => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/').map(a => [`${a.namespaceURI ?? ''}:${a.localName}`, a.value]).sort((a, b) => a[0].localeCompare(b[0]))
    : []
  return `${stableJson([node.nodeType === 9 ? 'document' : `${element.namespaceURI ?? ''}:${element.localName}`, attributes])}{${Array.from(node.childNodes).map(child => canonical(child)).filter(Boolean).join('')}}`
}

export function wordParts(entries: Map<string, Buffer>): string[] {
  if (!entries.has('word/document.xml'))
    throw new Error('DOCX_PACKAGE: missing word/document.xml')
  if (!entries.has('[Content_Types].xml'))
    throw new Error('DOCX_PACKAGE: missing [Content_Types].xml')
  return ['word/document.xml', ...[...entries.keys()].filter(name => /^word\/(?:header|footer)\d*\.xml$/.test(name)).sort()]
}

export function assertSafeXmlParts(entries: Map<string, Buffer>): void {
  for (const [name, data] of entries) {
    if (/\.(?:xml|rels)$/i.test(name))
      parseXml(data)
  }
}
