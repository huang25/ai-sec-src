import type { MinioService } from '../netdisk/storage/minio.service'
import { BadRequestException } from '@nestjs/common'

/** Bound actual bytes, not just object metadata, so a changed object cannot exhaust process memory. */
export async function readDocObject(minio: MinioService, objectKey: string, maxBytes: number): Promise<Buffer> {
  const stream = await minio.getObject(objectKey)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > maxBytes)
      throw new BadRequestException('文档对象超过本次操作的大小限制')
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, size)
}
