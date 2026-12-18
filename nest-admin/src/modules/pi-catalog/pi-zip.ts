import { inflateRawSync } from 'node:zlib'
import { BadRequestException } from '@nestjs/common'

/**
 * 最小 ZIP 读取器。
 *
 * 只做技能包需要的部分：读中央目录、按 local header 取数据、支持 store(0) 与 deflate(8)。
 * 明确拒绝：加密条目、zip64、跨盘、其它压缩算法、非相对路径（防 zip slip）。
 * 项目不引入第三方 zip 依赖，避免为一个上传功能增加攻击面。
 */

const EOCD_SIGNATURE = 0x06054B50
const CENTRAL_SIGNATURE = 0x02014B50
const LOCAL_SIGNATURE = 0x04034B50

export interface PiZipEntry {
  /** 归一化后的相对路径，分隔符统一为 / */
  path: string
  content: Buffer
}

export interface PiZipLimits {
  maxEntries?: number
  maxFileBytes?: number
  maxTotalBytes?: number
}

/**
 * 安全上限而非业务限制：只用来挡住 zip bomb 与明显的异常包，
 * 正常技能包（脚本、文档、少量二进制资源）远低于这些值。
 */
const DEFAULT_LIMITS: Required<PiZipLimits> = {
  maxEntries: 500,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
}

export function readZipArchive(buffer: Buffer, limits: PiZipLimits = {}): PiZipEntry[] {
  const { maxEntries, maxFileBytes, maxTotalBytes } = { ...DEFAULT_LIMITS, ...limits }
  if (buffer.length < 22)
    throw new BadRequestException('zip 文件过小，无法解析')

  const eocd = findEndOfCentralDirectory(buffer)
  if (eocd < 0)
    throw new BadRequestException('zip 文件不合法')

  const diskNumber = buffer.readUInt16LE(eocd + 4)
  const centralDisk = buffer.readUInt16LE(eocd + 6)
  if (diskNumber !== 0 || centralDisk !== 0)
    throw new BadRequestException('不支持分卷 zip 压缩包')

  const totalEntries = buffer.readUInt16LE(eocd + 10)
  const centralSize = buffer.readUInt32LE(eocd + 12)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (totalEntries === 0xFFFF || centralOffset === 0xFFFFFFFF || centralSize === 0xFFFFFFFF)
    throw new BadRequestException('不支持 zip64 压缩包')
  if (totalEntries > maxEntries)
    throw new BadRequestException(`zip 包内文件数超过上限 ${maxEntries} 个`)
  if (centralOffset + centralSize > buffer.length)
    throw new BadRequestException('zip 文件被截断')

  const entries: PiZipEntry[] = []
  let totalBytes = 0
  let offset = centralOffset

  for (let index = 0; index < totalEntries; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE)
      throw new BadRequestException('zip 中央目录损坏')

    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const uncompressedSize = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)

    if (offset + 46 + nameLength > buffer.length)
      throw new BadRequestException('zip 中央目录损坏')
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    offset += 46 + nameLength + extraLength + commentLength

    if (name.endsWith('/'))
      continue
    if ((flags & 0x1) !== 0)
      throw new BadRequestException('不支持加密的 zip 条目')
    if (uncompressedSize > maxFileBytes)
      throw new BadRequestException(`zip 条目 ${name} 超过单文件大小上限`)

    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE)
      throw new BadRequestException('zip 本地文件头损坏')
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buffer.length)
      throw new BadRequestException('zip 条目数据被截断')

    const raw = buffer.subarray(dataStart, dataEnd)
    let content: Buffer
    if (method === 0) {
      content = Buffer.from(raw)
    }
    else if (method === 8) {
      try {
        content = inflateRawSync(raw)
      }
      catch {
        throw new BadRequestException(`zip 条目 ${name} 无法解压`)
      }
    }
    else {
      throw new BadRequestException(`不支持的 zip 压缩方式：${method}`)
    }

    if (content.length !== uncompressedSize)
      throw new BadRequestException(`zip 条目 ${name} 的大小不一致`)
    totalBytes += content.length
    if (totalBytes > maxTotalBytes)
      throw new BadRequestException('zip 解压后总大小超过上限')

    entries.push({ path: normalizeEntryPath(name), content })
  }

  return entries
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minimum = Math.max(0, buffer.length - 22 - 0xFFFF)
  for (let index = buffer.length - 22; index >= minimum; index--) {
    if (buffer.readUInt32LE(index) === EOCD_SIGNATURE)
      return index
  }
  return -1
}

/** 拒绝绝对路径、盘符、`..` 与空段，返回统一用 / 的相对路径。 */
function normalizeEntryPath(name: string): string {
  const normalized = name.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-z]:/i.test(normalized))
    throw new BadRequestException(`zip 条目 ${name} 必须是相对路径`)
  const segments = normalized.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..'))
    throw new BadRequestException(`zip 条目 ${name} 的路径不合法`)
  return segments.join('/')
}
