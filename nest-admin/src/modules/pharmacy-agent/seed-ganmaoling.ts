import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { Module } from '@nestjs/common'

import { NestFactory } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import dotenv from 'dotenv'
// ── MinIO 客户端（直接用 minio npm 包） ──
import * as Minio from 'minio'

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { DataSource } from 'typeorm'

import { PharmacyDrugFieldEntity } from './pharmacy-drug-field.entity'
import { PharmacyDrugEntity } from './pharmacy-drug.entity'
import { PharmacyMaterialEntity } from './pharmacy-material.entity'

/**
 * 种子数据初始化脚本：导入感冒灵胶囊数据（首营审核演示）。
 *
 * 用法：
 *   cd nest-admin && npx ts-node -r tsconfig-paths/register src/modules/pharmacy-agent/seed-ganmaoling.ts
 *
 * 功能：
 *   1. 读取 PDF 文件上传到 MinIO（<drugId>-original.pdf）
 *   2. PDF 转每页 PNG 上传到 MinIO（<drugId>-page-N.png）
 *   3. 创建药品记录（pharmacy_drugs 快照 + 扩展列）+ 字段行（pharmacy_drug_fields）
 *   4. 写入 AI 识别结果（draft.v1 JSON），状态置「已识别」
 *
 * 说明：
 *   - 页面图对象 key 按 `<fileKey minus .pdf>-page-N.png` 推导，不写资料表
 *   - tenant 口径与 PiScopeService 一致：user:<平台用户id>
 */
import 'reflect-metadata'

// 加载环境变量（与 app.module.ts 同优先级）
dotenv.config({ path: ['.env.local', `.env.${process.env.NODE_ENV || 'development'}`, '.env'] })

// ── 配置 ──
const PDF_PATH = join(process.cwd(), '..', 'docs', 'buding', 'sample-pdfs', '感冒灵胶囊-首营资料.pdf')
const DRAFT_PATH = join(process.cwd(), '..', 'docs', 'buding', 'sample-pdfs', 'draft(1)(2).json')
const SEED_USER_ID = 1 // 超管用户 ID
const TENANT_ID = `user:${SEED_USER_ID}`

// ── 字段定义（与 drug.service.ts 对齐） ──
const FIELD_SCHEMA = [
  { code: 'name', label: '通用名称', group: 'basic' },
  { code: 'tradeName', label: '商品名称', group: 'basic' },
  { code: 'spec', label: '规格', group: 'basic' },
  { code: 'form', label: '剂型', group: 'basic' },
  { code: 'category', label: '药品分类', group: 'basic' },
  { code: 'approval', label: '批准文号', group: 'approval' },
  { code: 'standard', label: '执行标准', group: 'approval' },
  { code: 'manufacturer', label: '生产企业', group: 'maker' },
  { code: 'license', label: '生产许可证编号', group: 'maker' },
  { code: 'address', label: '生产地址', group: 'maker' },
  { code: 'holder', label: '上市许可持有人', group: 'maker' },
  { code: 'storage', label: '储存条件', group: 'leaflet' },
  { code: 'shelfLife', label: '有效期', group: 'leaflet' },
  { code: 'prescription', label: '处方药', group: 'leaflet' },
  { code: 'indication', label: '功能主治', group: 'leaflet' },
  { code: 'dosage', label: '用法用量', group: 'leaflet' },
  { code: 'adverse', label: '不良反应', group: 'leaflet' },
  { code: 'contraindication', label: '禁忌', group: 'leaflet' },
] as const

const DRAFT_FIELD_MAP: Record<string, string> = {
  通用名称: 'name',
  商品名称: 'tradeName',
  规格: 'spec',
  剂型: 'form',
  药品分类: 'category',
  批准文号: 'approval',
  执行标准: 'standard',
  生产企业: 'manufacturer',
  生产许可证编号: 'license',
  生产地址: 'address',
  上市许可持有人: 'holder',
  储存条件: 'storage',
  贮藏: 'storage',
  有效期: 'shelfLife',
  处方药: 'prescription',
  功能主治: 'indication',
  用法用量: 'dosage',
  不良反应: 'adverse',
  禁忌: 'contraindication',
}

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        type: 'postgres' as const,
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT) || 5433,
        username: process.env.DB_USERNAME || 'newapi',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE || 'nest_admin',
        entities: [PharmacyDrugEntity, PharmacyDrugFieldEntity, PharmacyMaterialEntity],
        synchronize: false,
      }),
    }),
    TypeOrmModule.forFeature([PharmacyDrugEntity, PharmacyDrugFieldEntity, PharmacyMaterialEntity]),
  ],
})
class SeedModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] })
  const dataSource = app.get(DataSource)

  const drugRepo = dataSource.getRepository(PharmacyDrugEntity)
  const fieldRepo = dataSource.getRepository(PharmacyDrugFieldEntity)
  const materialRepo = dataSource.getRepository(PharmacyMaterialEntity)

  // MinIO client — endPoint 只接受主机名，端口单独传
  const rawEndpoint = (process.env.MINIO_ENDPOINT || 'http://127.0.0.1:9000').replace(/^https?:\/\//, '')
  const [endPoint, portStr] = rawEndpoint.split(':')
  const minioClient = new Minio.Client({
    endPoint,
    port: Number(portStr) || 9000,
    useSSL: (process.env.MINIO_ENDPOINT || '').startsWith('https'),
    accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
    secretKey: process.env.MINIO_SECRET_KEY,
  })
  const bucket = process.env.MINIO_BUCKET || 'ai-sec'

  // 检查是否已存在（幂等）
  const existing = await drugRepo.findOne({ where: { tenantId: TENANT_ID, name: '感冒灵胶囊' } })
  if (existing) {
    console.log(`感冒灵胶囊已存在（id=${existing.id}），跳过种子数据初始化`)
    await app.close()
    return
  }

  const drugId = randomUUID()

  // 1. 读取 PDF
  console.log('读取 PDF 文件...')
  const pdfBuffer = readFileSync(PDF_PATH)
  const fileName = '感冒灵胶囊-首营资料.pdf'

  // 2. 上传 PDF 到 MinIO（key 规则与 DrugService.importPdf 一致）
  console.log('上传 PDF 到 MinIO...')
  const pdfKey = `pharmacy/${SEED_USER_ID}/${drugId}-original.pdf`
  await minioClient.putObject(bucket, pdfKey, pdfBuffer, pdfBuffer.length, { 'Content-Type': 'application/pdf' })

  // 3. PDF 转图片
  console.log('PDF 转图片...')
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    disableWorker: true,
    isEvalSupported: false,
  } as any)
  const doc = await loadingTask.promise
  const pageCount = doc.numPages

  const pageUploads: { pageNumber: number, size: number }[] = []
  for (let i = 1; i <= pageCount; i++) {
    const page = await doc.getPage(i)
    const viewport = page.getViewport({ scale: 2.0 })
    const canvas = createCanvas(viewport.width, viewport.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, viewport.width, viewport.height)
    await page.render({ canvasContext: ctx as any, viewport } as any).promise
    const pageKey = `${pdfKey.replace(/\.pdf$/i, '')}-page-${i}.png`
    const pngBuffer = canvas.toBuffer('image/png')
    await minioClient.putObject(bucket, pageKey, pngBuffer, pngBuffer.length, { 'Content-Type': 'image/png' })
    pageUploads.push({ pageNumber: i, size: pngBuffer.length })
    page.cleanup()
  }
  try {
    await (loadingTask as any).destroy()
  }
  catch {
    /* ignore */
  }
  console.log(`已渲染并上传 ${pageCount} 页图片`)

  // 4. 创建药品记录（快照 + 扩展列）
  console.log('创建药品记录...')
  await drugRepo.insert({
    id: drugId,
    tenantId: TENANT_ID,
    name: '感冒灵胶囊',
    status: '待识别',
    sourceFileName: fileName,
    createdBy: SEED_USER_ID,
    fileSize: pdfBuffer.length,
    fileKey: pdfKey,
    pages: pageCount,
    node: 'goods',
  })

  // 5. 登记资料附件：PDF 原文件 + 每页解析图片（资料管理可见/可下载/可预览）
  console.log('登记资料附件记录...')
  await materialRepo.insert({
    tenantId: TENANT_ID,
    drugId,
    name: fileName,
    extension: '.pdf',
    mimeType: 'application/pdf',
    sizeBytes: pdfBuffer.length,
    category: '',
    objectKey: pdfKey,
    uploadedBy: SEED_USER_ID,
  })
  for (const page of pageUploads) {
    await materialRepo.insert({
      tenantId: TENANT_ID,
      drugId,
      name: `page-${page.pageNumber}.png`,
      extension: '.png',
      mimeType: 'image/png',
      sizeBytes: page.size,
      category: '',
      objectKey: `${pdfKey.replace(/\.pdf$/i, '')}-page-${page.pageNumber}.png`,
      uploadedBy: SEED_USER_ID,
    })
  }
  console.log(`已登记 ${1 + pageUploads.length} 条资料（PDF + ${pageUploads.length} 张图片）`)

  // 6. 初始化字段行
  console.log('初始化字段行...')
  const fieldRows = FIELD_SCHEMA.map(f => fieldRepo.create({
    tenantId: TENANT_ID,
    drugId,
    fieldCode: f.code,
    fieldLabel: f.label,
    fieldGroup: f.group,
    fieldValue: null,
    ocrStatus: 'missing',
    valueSource: '识别',
  }))
  await fieldRepo.save(fieldRows)

  // 7. 写入 AI 识别结果
  console.log('写入 AI 识别结果...')
  const draft = JSON.parse(readFileSync(DRAFT_PATH, 'utf-8'))

  // 存储识别结果 JSON 到 MinIO（key 规则与 DrugService.applyOcrResult 一致）
  const draftKey = `pharmacy/${SEED_USER_ID}/${drugId}-draft.json`
  const draftJson = JSON.stringify(draft)
  await minioClient.putObject(bucket, draftKey, draftJson, Buffer.byteLength(draftJson), { 'Content-Type': 'application/json' })

  // 更新字段行
  const existingFields = await fieldRepo.find({ where: { tenantId: TENANT_ID, drugId } })
  const fieldMap = new Map(existingFields.map(f => [f.fieldCode, f]))

  for (const item of (draft.fields || [])) {
    const code = DRAFT_FIELD_MAP[item.field]
    if (!code)
      continue
    const field = fieldMap.get(code)
    if (!field)
      continue

    let val = item.value
    if (code === 'prescription' && typeof val === 'string') {
      val = !val.startsWith('否') && !val.includes('OTC')
    }

    field.fieldValue = val != null ? String(val) : null
    field.ocrStatus = item.status === 'ok'
      ? (item.method && item.method.startsWith('derive_') ? 'derived' : 'ok')
      : 'missing'
    field.ocrPage = item.page ?? null
    field.ocrBbox = item.bbox_norm ?? null
    field.ocrMethod = item.method ?? null
    field.valueSource = '识别'
  }
  await fieldRepo.save(existingFields)

  // 更新药品状态
  await drugRepo.update({ id: drugId, tenantId: TENANT_ID }, {
    name: String((draft.fields || []).find((f: any) => f.field === '通用名称')?.value || '感冒灵胶囊').slice(0, 300),
    status: '已识别',
    ocrDraftKey: draftKey,
    reviewHints: draft.review_hints || null,
  })

  console.log(`✅ 种子数据初始化完成：感冒灵胶囊（id=${drugId}，${pageCount} 页，${existingFields.length} 个字段）`)
  await app.close()
}

main().catch((err) => {
  console.error('种子数据初始化失败:', err)
  process.exit(1)
})
