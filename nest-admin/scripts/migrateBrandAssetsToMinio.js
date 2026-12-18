/**
 * 品牌图片存量迁移：/upload/... 本地文件 → MinIO，回写 config_json
 *
 * 用法（在 nest-admin 目录下执行）：
 *   NODE_ENV=development node scripts/migrateBrandAssetsToMinio.js --dry-run
 *   NODE_ENV=development node scripts/migrateBrandAssetsToMinio.js
 *
 * 说明：
 * - 幂等：已迁移（值为 brand/ 前缀或完整 URL）的字段跳过；objectKey 固定为 brand/migrated/<原路径>
 * - 原 /upload/... 本地文件不删除，回滚时把 config_json 改回原路径即可
 * - --dry-run 只统计不上传、不写库
 */
const fs = require('node:fs/promises')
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

const DRY_RUN = process.argv.includes('--dry-run')
const ASSET_FIELDS = ['platformLogoFull', 'logoSingle', 'loginBackground']
const LOCAL_UPLOAD_ROOT = path.join(CWD, 'public', 'upload')

function parseEndpoint(raw) {
  const value = /^https?:\/\//.test(raw || '') ? raw : `http://${raw || '127.0.0.1:9000'}`
  const url = new URL(value)
  return {
    endPoint: url.hostname,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    useSSL: url.protocol === 'https:',
  }
}

function guessContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  }[ext] || 'application/octet-stream'
}

async function main() {
  const endpoint = parseEndpoint(process.env.MINIO_ENDPOINT)
  const bucket = process.env.MINIO_BUCKET || 'ai-sec'
  const client = new Client({
    endPoint: endpoint.endPoint,
    port: endpoint.port,
    useSSL: endpoint.useSSL || process.env.MINIO_SECURE === 'true',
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
    synchronize: false,
    entities: [],
  })
  await dataSource.initialize()

  const rows = await dataSource.query('SELECT id, name, config_json FROM sys_enterprise_config_scheme ORDER BY id')
  const stats = { rows: rows.length, fields: 0, uploaded: 0, missing: 0, failed: 0, updated: 0 }

  for (const row of rows) {
    let config
    try {
      config = JSON.parse(row.config_json)
    }
    catch {
      console.warn(`[跳过] 方案 ${row.id} config_json 非法`)
      continue
    }

    let dirty = false
    for (const field of ASSET_FIELDS) {
      const value = config[field]
      if (!value || !value.startsWith('/upload/'))
        continue
      stats.fields++

      const relative = value.replace(/^\/+/, '')
      const localFile = path.join(LOCAL_UPLOAD_ROOT, relative.slice('upload/'.length))
      const objectKey = `brand/migrated/${relative}`

      let body
      try {
        body = await fs.readFile(localFile)
      }
      catch {
        stats.missing++
        console.warn(`[缺失] 方案 ${row.id}.${field} 本地文件不存在: ${localFile}`)
        continue
      }

      if (!DRY_RUN) {
        try {
          await client.putObject(bucket, objectKey, body, body.length, {
            'Content-Type': guessContentType(localFile),
          })
          stats.uploaded++
        }
        catch (error) {
          stats.failed++
          console.warn(`[失败] 上传 ${objectKey}: ${error.message}`)
          continue
        }
      }

      config[field] = objectKey
      dirty = true
      console.log(`${DRY_RUN ? '[预演]' : '[迁移]'} ${row.id}.${field}: ${value} → ${objectKey}`)
    }

    if (dirty && !DRY_RUN) {
      await dataSource.query(
        'UPDATE sys_enterprise_config_scheme SET config_json = $1, updated_at = now() WHERE id = $2',
        [JSON.stringify(config), row.id],
      )
      stats.updated++
    }
  }

  await dataSource.destroy()
  console.log('迁移完成:', JSON.stringify(stats))
  if (DRY_RUN)
    console.log('（--dry-run，未上传、未写库）')
}

main().catch((error) => {
  console.error('迁移失败:', error)
  process.exitCode = 1
})
