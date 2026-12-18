import type { Readable } from 'node:stream'

import { Readable as ReadableStream } from 'node:stream'

/**
 * 最小 ZIP 写入器：只做 store（不压缩）。
 *
 * 不引入第三方 zip 依赖（与 pi-zip.ts 的取舍一致）。资料批量下载需要在
 * 流式读取对象存储的同时写包，因此用 data descriptor（GP bit 3）在数据
 * 之后回填 CRC 与大小，避免把整批文件读进内存。文件名使用 UTF-8（bit 11）。
 */

/** 批量上限（50 份 / 200 MB）远小于 4 GB，不需要 zip64 */
const LOCAL_SIGNATURE = 0x04034B50
const CENTRAL_SIGNATURE = 0x02014B50
const EOCD_SIGNATURE = 0x06054B50
const DESCRIPTOR_SIGNATURE = 0x08074B50
const FLAG_UTF8_AND_DESCRIPTOR = 0x0808
const VERSION = 20

export interface ZipSourceEntry {
  /** 包内文件名（已去重、已去除路径） */
  name: string
  /** 预检得到的字节数，仅用于大小上限判断 */
  size: number
  open: () => Promise<Readable>
}

export function createStoredZipStream(entries: ZipSourceEntry[]): Readable {
  return ReadableStream.from(zipChunks(entries))
}

async function* zipChunks(entries: ZipSourceEntry[]): AsyncGenerator<Buffer> {
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const stamp = dosDateTime(new Date())
    const localOffset = offset

    const header = localHeader(name, stamp)
    offset += header.length
    yield header

    let crc = 0xFFFFFFFF
    let written = 0
    const stream = await entry.open()
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      crc = crc32Update(crc, buffer)
      written += buffer.length
      offset += buffer.length
      yield buffer
    }
    const checksum = (crc ^ 0xFFFFFFFF) >>> 0

    const descriptor = dataDescriptor(checksum, written)
    offset += descriptor.length
    yield descriptor

    central.push(centralRecord(name, checksum, written, localOffset, stamp))
  }

  const centralBuffer = Buffer.concat(central)
  yield centralBuffer
  yield endOfCentralDirectory(entries.length, centralBuffer.length, offset)
}

interface DosStamp {
  time: number
  date: number
}

const shanghaiFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function dosDateTime(date: Date): DosStamp {
  const parts = Object.fromEntries(
    shanghaiFormat.formatToParts(date).map(part => [part.type, part.value]),
  ) as Record<string, string>
  const year = Math.max(1980, Number(parts.year))
  const month = Number(parts.month)
  const day = Number(parts.day)
  const hour = Number(parts.hour) % 24
  const minute = Number(parts.minute)
  const second = Number(parts.second)
  return {
    time: (hour << 11) | (minute << 5) | Math.floor(second / 2),
    date: ((year - 1980) << 9) | (month << 5) | day,
  }
}

function localHeader(name: Buffer, stamp: DosStamp): Buffer {
  const buffer = Buffer.alloc(30)
  buffer.writeUInt32LE(LOCAL_SIGNATURE, 0)
  buffer.writeUInt16LE(VERSION, 4)
  buffer.writeUInt16LE(FLAG_UTF8_AND_DESCRIPTOR, 6)
  buffer.writeUInt16LE(0, 8)
  buffer.writeUInt16LE(stamp.time, 10)
  buffer.writeUInt16LE(stamp.date, 12)
  // bit 3：CRC 与大小写在数据后的 descriptor 中
  buffer.writeUInt32LE(0, 14)
  buffer.writeUInt32LE(0, 18)
  buffer.writeUInt32LE(0, 22)
  buffer.writeUInt16LE(name.length, 26)
  buffer.writeUInt16LE(0, 28)
  return Buffer.concat([buffer, name])
}

function dataDescriptor(checksum: number, size: number): Buffer {
  const buffer = Buffer.alloc(16)
  buffer.writeUInt32LE(DESCRIPTOR_SIGNATURE, 0)
  buffer.writeUInt32LE(checksum, 4)
  buffer.writeUInt32LE(size, 8)
  buffer.writeUInt32LE(size, 12)
  return buffer
}

function centralRecord(name: Buffer, checksum: number, size: number, localOffset: number, stamp: DosStamp): Buffer {
  const buffer = Buffer.alloc(46)
  buffer.writeUInt32LE(CENTRAL_SIGNATURE, 0)
  buffer.writeUInt16LE(VERSION, 4)
  buffer.writeUInt16LE(VERSION, 6)
  buffer.writeUInt16LE(FLAG_UTF8_AND_DESCRIPTOR, 8)
  buffer.writeUInt16LE(0, 10)
  buffer.writeUInt16LE(stamp.time, 12)
  buffer.writeUInt16LE(stamp.date, 14)
  buffer.writeUInt32LE(checksum, 16)
  buffer.writeUInt32LE(size, 20)
  buffer.writeUInt32LE(size, 24)
  buffer.writeUInt16LE(name.length, 28)
  buffer.writeUInt16LE(0, 30)
  buffer.writeUInt16LE(0, 32)
  buffer.writeUInt16LE(0, 34)
  buffer.writeUInt16LE(0, 36)
  buffer.writeUInt32LE(0, 38)
  buffer.writeUInt32LE(localOffset, 42)
  return Buffer.concat([buffer, name])
}

function endOfCentralDirectory(count: number, centralSize: number, centralOffset: number): Buffer {
  const buffer = Buffer.alloc(22)
  buffer.writeUInt32LE(EOCD_SIGNATURE, 0)
  buffer.writeUInt16LE(0, 4)
  buffer.writeUInt16LE(0, 6)
  buffer.writeUInt16LE(count, 8)
  buffer.writeUInt16LE(count, 10)
  buffer.writeUInt32LE(centralSize, 12)
  buffer.writeUInt32LE(centralOffset, 16)
  buffer.writeUInt16LE(0, 20)
  return buffer
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++)
      value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32Update(crc: number, buffer: Buffer): number {
  let value = crc
  for (const byte of buffer)
    value = CRC_TABLE[(value ^ byte) & 0xFF] ^ (value >>> 8)
  return value >>> 0
}
