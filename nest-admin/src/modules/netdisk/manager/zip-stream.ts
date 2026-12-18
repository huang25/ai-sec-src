import type { Readable } from 'node:stream'

import { PassThrough } from 'node:stream'

/**
 * 流式生成 ZIP（store 模式，不压缩）。
 *
 * 不引入额外依赖：网盘批量下载只需"一个压缩包"，文件本身多为图片/视频/文档，
 * 再压缩收益有限；这里按顺序写入 local header + 文件流 + data descriptor，
 * 最后写中央目录，避免把整个包缓存在内存里。
 */
export interface ZipEntrySource {
  /** 压缩包内路径，允许包含 / */
  name: string
  /** 按需打开文件流，保证同时只打开有限个对象流 */
  open: () => Promise<Readable>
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

function crc32Update(crc: number, buffer: Buffer) {
  let value = crc
  for (let index = 0; index < buffer.length; index++)
    value = CRC_TABLE[(value ^ buffer[index]) & 0xFF] ^ (value >>> 8)
  return value >>> 0
}

function dosDateTime(date: Date) {
  const year = Math.max(1980, date.getFullYear())
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

function sanitizeEntryName(raw: string, used: Set<string>) {
  const cleaned = String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter(part => part && part !== '.' && part !== '..')
    .join('/') || '未命名文件'

  let candidate = cleaned
  if (used.has(candidate)) {
    const slash = candidate.lastIndexOf('/')
    const dir = slash >= 0 ? candidate.slice(0, slash + 1) : ''
    const file = slash >= 0 ? candidate.slice(slash + 1) : candidate
    const dot = file.lastIndexOf('.')
    const ext = dot > 0 ? file.slice(dot) : ''
    const base = dot > 0 ? file.slice(0, dot) : file
    let index = 2
    do {
      candidate = `${dir}${base} (${index})${ext}`
      index += 1
    } while (used.has(candidate))
  }
  used.add(candidate)
  return candidate
}

function writeChunk(out: PassThrough, chunk: Buffer): Promise<void> {
  if (out.destroyed)
    return Promise.reject(new Error('下载已中断'))
  if (out.write(chunk))
    return Promise.resolve()
  return new Promise((resolve, reject) => {
    function cleanup() {
      out.off('drain', onDrain)
      out.off('close', onClose)
      out.off('error', onError)
    }
    function onDrain() {
      cleanup()
      resolve()
    }
    function onClose() {
      cleanup()
      reject(new Error('下载已中断'))
    }
    function onError(error: Error) {
      cleanup()
      reject(error)
    }
    out.once('drain', onDrain)
    out.once('close', onClose)
    out.once('error', onError)
  })
}

interface CentralRecord {
  name: Buffer
  crc: number
  size: number
  offset: number
  flags: number
  time: number
  date: number
}

export function createZipStream(entries: ZipEntrySource[]): Readable {
  const out = new PassThrough()

  void (async () => {
    const usedNames = new Set<string>()
    const central: CentralRecord[] = []
    const now = dosDateTime(new Date())
    let offset = 0

    for (const entry of entries) {
      const name = Buffer.from(sanitizeEntryName(entry.name, usedNames), 'utf8')
      // bit 3: 之后使用 data descriptor；bit 11: UTF-8 文件名
      const flags = 0x0008 | 0x0800
      const localHeader = Buffer.alloc(30)
      localHeader.writeUInt32LE(0x04034B50, 0)
      localHeader.writeUInt16LE(20, 4)
      localHeader.writeUInt16LE(flags, 6)
      localHeader.writeUInt16LE(0, 8)
      localHeader.writeUInt16LE(now.time, 10)
      localHeader.writeUInt16LE(now.date, 12)
      localHeader.writeUInt32LE(0, 14)
      localHeader.writeUInt32LE(0, 18)
      localHeader.writeUInt32LE(0, 22)
      localHeader.writeUInt16LE(name.length, 26)
      localHeader.writeUInt16LE(0, 28)

      const localOffset = offset
      await writeChunk(out, localHeader)
      await writeChunk(out, name)
      offset += localHeader.length + name.length

      const stream = await entry.open()
      let crc = 0xFFFFFFFF
      let size = 0
      try {
        for await (const chunk of stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
          crc = crc32Update(crc, buffer)
          size += buffer.length
          offset += buffer.length
          await writeChunk(out, buffer)
        }
      }
      finally {
        stream.destroy()
      }

      const finalCrc = (crc ^ 0xFFFFFFFF) >>> 0
      const descriptor = Buffer.alloc(16)
      descriptor.writeUInt32LE(0x08074B50, 0)
      descriptor.writeUInt32LE(finalCrc, 4)
      descriptor.writeUInt32LE(size, 8)
      descriptor.writeUInt32LE(size, 12)
      await writeChunk(out, descriptor)
      offset += descriptor.length

      central.push({
        name,
        crc: finalCrc,
        size,
        offset: localOffset,
        flags,
        time: now.time,
        date: now.date,
      })
    }

    const centralOffset = offset
    for (const item of central) {
      const header = Buffer.alloc(46)
      header.writeUInt32LE(0x02014B50, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(20, 6)
      header.writeUInt16LE(item.flags, 8)
      header.writeUInt16LE(0, 10)
      header.writeUInt16LE(item.time, 12)
      header.writeUInt16LE(item.date, 14)
      header.writeUInt32LE(item.crc, 16)
      header.writeUInt32LE(item.size, 20)
      header.writeUInt32LE(item.size, 24)
      header.writeUInt16LE(item.name.length, 28)
      header.writeUInt16LE(0, 30)
      header.writeUInt16LE(0, 32)
      header.writeUInt16LE(0, 34)
      header.writeUInt16LE(0, 36)
      header.writeUInt32LE(0, 38)
      header.writeUInt32LE(item.offset, 42)
      await writeChunk(out, header)
      await writeChunk(out, item.name)
      offset += header.length + item.name.length
    }

    const centralSize = offset - centralOffset
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054B50, 0)
    end.writeUInt16LE(0, 4)
    end.writeUInt16LE(0, 6)
    end.writeUInt16LE(central.length, 8)
    end.writeUInt16LE(central.length, 10)
    end.writeUInt32LE(centralSize, 12)
    end.writeUInt32LE(centralOffset, 16)
    end.writeUInt16LE(0, 20)
    await writeChunk(out, end)
    out.end()
  })().catch((error) => {
    out.destroy(error as Error)
  })

  return out
}
