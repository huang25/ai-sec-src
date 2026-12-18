/**
 * 网盘文件元数据回填
 *
 * 作用：把对象存储里已有对象的 x-amz-meta-uploader-id / put-time 写入 netdisk_file 表，
 * 并补齐每级上级目录的 dir 记录，使「文件列表」能显示上传人。
 *
 * 用法（在 nest-admin 目录下执行）：
 *   NODE_ENV=development node scripts/backfillNetdiskFileMeta.js
 *   NODE_ENV=production node scripts/backfillNetdiskFileMeta.js --dry-run
 *
 * 说明：
 * - 幂等：按 path 冲突更新，只补空字段（COALESCE），不会覆盖接口新写入的数据
 * - 老对象若没有 uploader-id 元数据，会保留空值（列表显示 —）
 * - --dry-run 只统计不写库
 */
const path = require('node:path')
const dotenv = require('dotenv')
const { Client } = require('minio')
const { DataSource } = require('typeorm')

const CWD = path.resolve(__dirname, '..')
process.env.NODE_ENV = process.env.NODE_ENV || 'development'

dotenv.config({
  path: [
    path.join(CWD, '.env.local'),
    path.join(CWD, `.env.${process.env.NODE_ENV}`),
    path.join(CWD, '.env'),
  ],
})

const NETDISK_ROOT = 'netdisk/'
const BATCH_SIZE = 500
/** 非 ASCII 元数据在写入时用该前缀标记为 base64（与 minio.service 保持一致） */
const META_ENCODE_PREFIX = 'b64:'
const DRY_RUN = process.argv.includes('--dry-run')

function parseEndpoint(raw) {
  const value = /^https?:\/\//.test(raw) ? raw : `http://${raw}`
  const url = new URL(value)
  return {
    endPoint: url.hostname,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    useSSL: url.protocol === 'https:',
  }
}

function decodeMetaValue(value) {
  if (!value)
    return ''
  if (!value.startsWith(META_ENCODE_PREFIX))
    return value
  return Buffer.from(value.slice(META_ENCODE_PREFIX.length), 'base64').toString('utf8')
}

function readMeta(metaData, key) {
  if (!metaData)
    return undefined
  const value = metaData[`x-amz-meta-${key}`] ?? metaData[key]
  if (value === undefined || value === null)
    return undefined
  return decodeMetaValue(String(value))
}

function toInt(value) {
  if (value === undefined)
    return null
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : null
}

function toDate(value) {
  if (!value)
    return null
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0)
    return new Date(numeric)
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

async function flush(dataSource, rows) {
  if (rows.length === 0 || DRY_RUN) {
    if (DRY_RUN)
      rows.length = 0
    return
  }

  await dataSource.transaction(async (manager) => {
    for (const row of rows) {
      await manager.query(
        `INSERT INTO netdisk_file (path, type, size, uploader_id, put_time)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (path) DO UPDATE SET
           type = EXCLUDED.type,
           size = COALESCE(EXCLUDED.size, netdisk_file.size),
           uploader_id = COALESCE(EXCLUDED.uploader_id, netdisk_file.uploader_id),
           put_time = COALESCE(EXCLUDED.put_time, netdisk_file.put_time),
           updated_at = now()`,
        [row.path, row.type, row.size ?? null, row.uploaderId ?? null, row.putTime ?? null],
      )
    }
  })
  rows.length = 0
}

async function main() {
  const endpoint = parseEndpoint(process.env.MINIO_ENDPOINT || '127.0.0.1:9000')
  const bucket = process.env.MINIO_BUCKET || 'ai-sec'

  const client = new Client({
    endPoint: endpoint.endPoint,
    port: endpoint.port,
    useSSL: process.env.MINIO_SECURE === 'true' || endpoint.useSSL,
    accessKey: process.env.MINIO_ACCESS_KEY,
    secretKey: process.env.MINIO_SECRET_KEY,
    region: process.env.MINIO_REGION || 'us-east-1',
    pathStyle: true,
  })

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    username: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  })

  await dataSource.initialize()
  console.log(`[backfill] 开始扫描 s3://${bucket}/${NETDISK_ROOT}${DRY_RUN ? '（dry-run，不写库）' : ''}`)

  const rows = []
  const dirUploaders = new Map()
  let scanned = 0
  let failed = 0

  try {
    const stream = client.listObjectsV2(bucket, NETDISK_ROOT, true)
    for await (const object of stream) {
      if (!object || !object.name)
        continue

      const relativePath = object.name.slice(NETDISK_ROOT.length)
      if (!relativePath)
        continue

      scanned += 1
      let uploaderId = null
      let putTime = null
      let size = Number(object.size) || 0

      try {
        const stat = await client.statObject(bucket, object.name)
        uploaderId = toInt(readMeta(stat.metaData, 'uploader-id'))
        putTime = toDate(readMeta(stat.metaData, 'put-time'))
        size = Number(stat.size) || size
      }
      catch (error) {
        failed += 1
        console.warn(`[backfill] 读取元数据失败 ${object.name}: ${error.message}`)
      }

      if (object.name.endsWith('/')) {
        rows.push({ path: relativePath, type: 'dir', uploaderId, putTime })
      }
      else {
        rows.push({ path: relativePath, type: 'file', size, uploaderId, putTime })

        // 补齐上级目录：上传人取该目录下第一个已知上传人
        const segments = relativePath.split('/')
        segments.pop()
        let prefix = ''
        for (const segment of segments) {
          prefix += `${segment}/`
          if (!dirUploaders.has(prefix))
            dirUploaders.set(prefix, uploaderId)
        }
      }

      if (rows.length >= BATCH_SIZE) {
        await flush(dataSource, rows)
        console.log(`[backfill] 已处理 ${scanned} 个对象`)
      }
    }

    for (const [dirPath, uploaderId] of dirUploaders)
      rows.push({ path: dirPath, type: 'dir', uploaderId })

    await flush(dataSource, rows)
  }
  finally {
    await dataSource.destroy()
  }

  console.log(`[backfill] 完成：扫描对象 ${scanned} 个，读取失败 ${failed} 个`)
}

main().catch((error) => {
  console.error('[backfill] 执行失败:', error)
  process.exitCode = 1
})
