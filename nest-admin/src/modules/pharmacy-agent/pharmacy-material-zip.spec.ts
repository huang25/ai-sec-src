import type { Readable } from 'node:stream'

import type { ZipSourceEntry } from './pharmacy-material-zip'

import { Readable as ReadableStream } from 'node:stream'

import { describe, expect, it } from '@jest/globals'
import { createStoredZipStream } from './pharmacy-material-zip'

const LOCAL_SIGNATURE = 0x04034B50
const CENTRAL_SIGNATURE = 0x02014B50
const EOCD_SIGNATURE = 0x06054B50
const DESCRIPTOR_SIGNATURE = 0x08074B50
const FLAG_UTF8_AND_DESCRIPTOR = 0x0808

interface ZipInput {
  name: string
  content: Buffer
  chunks?: number
}

function split(buffer: Buffer, count: number): Buffer[] {
  if (count <= 1 || buffer.length === 0)
    return buffer.length === 0 ? [] : [buffer]
  const size = Math.ceil(buffer.length / count)
  const parts: Buffer[] = []
  for (let offset = 0; offset < buffer.length; offset += size)
    parts.push(buffer.subarray(offset, offset + size))
  return parts
}

async function collect(input: ZipInput[]): Promise<Buffer> {
  const entries: ZipSourceEntry[] = input.map(item => ({
    name: item.name,
    size: item.content.length,
    open: async () => ReadableStream.from(split(item.content, item.chunks ?? 1)) as Readable,
  }))
  const stream = createStoredZipStream(entries)
  const chunks: Buffer[] = []
  for await (const chunk of stream)
    chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

function eocdOffset(zip: Buffer): number {
  return zip.length - 22
}

describe('createStoredZipStream', () => {
  it('写入本地头、data descriptor、中央目录与 EOCD', async () => {
    const name = '说明书.pdf'
    const content = Buffer.from('hello')
    const zip = await collect([{ name, content }])
    const nameBytes = Buffer.byteLength(name)

    expect(zip.readUInt32LE(0)).toBe(LOCAL_SIGNATURE)
    expect(zip.readUInt16LE(6)).toBe(FLAG_UTF8_AND_DESCRIPTOR)
    expect(zip.readUInt16LE(26)).toBe(nameBytes)

    const dataOffset = 30 + nameBytes
    expect(zip.subarray(dataOffset, dataOffset + content.length).toString()).toBe('hello')

    const descriptorOffset = dataOffset + content.length
    expect(zip.readUInt32LE(descriptorOffset)).toBe(DESCRIPTOR_SIGNATURE)
    expect(zip.readUInt32LE(descriptorOffset + 4)).toBe(0x3610A686)
    expect(zip.readUInt32LE(descriptorOffset + 8)).toBe(content.length)

    const centralOffset = descriptorOffset + 16
    expect(zip.readUInt32LE(centralOffset)).toBe(CENTRAL_SIGNATURE)
    expect(zip.readUInt32LE(centralOffset + 16)).toBe(0x3610A686)
    expect(zip.readUInt32LE(centralOffset + 20)).toBe(content.length)

    const eocd = eocdOffset(zip)
    expect(zip.readUInt32LE(eocd)).toBe(EOCD_SIGNATURE)
    expect(zip.readUInt16LE(eocd + 10)).toBe(1)
    expect(zip.readUInt32LE(eocd + 16)).toBe(centralOffset)
  })

  it('多文件按传入顺序写入，分块读取不影响 CRC 与大小', async () => {
    const first = Buffer.from('A')
    const second = Buffer.from('BBBBBB')
    const zip = await collect([
      { name: 'a.pdf', content: first },
      { name: 'b.pdf', content: second, chunks: 3 },
    ])

    const firstNameLength = Buffer.byteLength('a.pdf')
    const firstDataOffset = 30 + firstNameLength
    expect(zip.subarray(firstDataOffset, firstDataOffset + 1).toString()).toBe('A')

    const secondLocalOffset = firstDataOffset + first.length + 16
    expect(zip.readUInt32LE(secondLocalOffset)).toBe(LOCAL_SIGNATURE)
    const secondNameLength = Buffer.byteLength('b.pdf')
    const secondDataOffset = secondLocalOffset + 30 + secondNameLength
    expect(zip.subarray(secondDataOffset, secondDataOffset + second.length).toString()).toBe('BBBBBB')
    expect(zip.readUInt32LE(secondDataOffset + second.length + 4)).toBe(0xC9FFC5CE)

    const eocd = eocdOffset(zip)
    expect(zip.readUInt16LE(eocd + 10)).toBe(2)
    expect(zip.readUInt32LE(eocd + 16)).toBe(secondLocalOffset + 30 + secondNameLength + second.length + 16)
  })

  it('空文件与空列表也生成合法 ZIP', async () => {
    const empty = await collect([{ name: 'empty.pdf', content: Buffer.alloc(0) }])
    const emptyDescriptor = 30 + Buffer.byteLength('empty.pdf')
    expect(empty.readUInt32LE(emptyDescriptor + 4)).toBe(0)

    const none = await collect([])
    expect(none.readUInt32LE(eocdOffset(none))).toBe(EOCD_SIGNATURE)
    expect(none.readUInt16LE(eocdOffset(none) + 10)).toBe(0)
  })
})
