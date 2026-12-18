import type { MultipartFile } from '@fastify/multipart'
import type { Readable } from 'node:stream'

import type { FindOptionsWhere } from 'typeorm'
import type { ZipSourceEntry } from './pharmacy-material-zip'
import { createHash, randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Between, ILike, In, IsNull, LessThan, MoreThanOrEqual, Not, Repository } from 'typeorm'
import { assertDayRange, dayRangeBounds } from '~/common/utils/day-range'
import { MinioService } from '~/modules/netdisk/storage/minio.service'

import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { PharmacyDrugEntity } from './pharmacy-drug.entity'
import {
  MATERIAL_EXTENSIONS,
  MATERIAL_PAGE_CATEGORY,
  MATERIAL_PREVIEW_EXTENSIONS,
  MATERIAL_ZIP_MAX_BYTES,
  materialMimeOf,
  sniffMaterialContent,
} from './pharmacy-material.constants'
import {
  ListPharmacyMaterialsDto,
  MaterialIdsDto,
  UpdatePharmacyMaterialDto,
} from './pharmacy-material.dto'
import { PharmacyMaterialEntity } from './pharmacy-material.entity'

export type MaterialUploadStatus = 'added' | 'skipped' | 'failed'

export interface MaterialUploadResult {
  name: string
  status: MaterialUploadStatus
  reason?: string
  id?: number
}

export interface MaterialDownload {
  stream: Readable
  name: string
  mimeType: string
  size: number
}

export interface MaterialZipDownload {
  entries: ZipSourceEntry[]
  fileName: string
  skipped: number
}

const shanghaiFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

@Injectable()
export class PharmacyMaterialService {
  constructor(
    @InjectRepository(PharmacyDrugEntity) private readonly drugs: Repository<PharmacyDrugEntity>,
    @InjectRepository(PharmacyMaterialEntity) private readonly materials: Repository<PharmacyMaterialEntity>,
    private readonly minio: MinioService,
    private readonly operationLog: OperationLogService,
  ) {}

  /** 服务端分页 + 名称搜索 + 分类筛选；同时返回未筛选总数供页头计数 */
  async list(drugId: string, dto: ListPharmacyMaterialsDto) {
    const { tenantId } = await this.requireDrugForMaterials(drugId)

    // 原文页面图（PDF 逐页渲染图）不算业务资料：列表口径统一排除
    const baseWhere: FindOptionsWhere<PharmacyMaterialEntity> = {
      tenantId,
      drugId,
      deletedAt: IsNull(),
      category: Not(MATERIAL_PAGE_CATEGORY),
    }
    const where: FindOptionsWhere<PharmacyMaterialEntity> = { ...baseWhere }

    const keyword = dto.keyword.trim()
    if (keyword)
      where.name = ILike(likePattern(keyword))
    if (dto.category === 'uncategorized')
      where.category = ''
    else if (dto.category !== 'all')
      where.category = dto.category
    // 上传时间区间（含首尾两天，按北京时间切日）：只收敛筛选后的结果，不影响页头未筛选总数
    assertDayRange(dto.startDate, dto.endDate)
    const dayRange = dayRangeBounds(dto.startDate, dto.endDate)
    if (dayRange.start && dayRange.endExclusive)
      where.createdAt = Between(dayRange.start, new Date(dayRange.endExclusive.getTime() - 1))
    else if (dayRange.start)
      where.createdAt = MoreThanOrEqual(dayRange.start)
    else if (dayRange.endExclusive)
      where.createdAt = LessThan(new Date(dayRange.endExclusive.getTime() - 1))

    const allTotal = await this.materials.count({ where: baseWhere })
    const total = await this.materials.count({ where })
    const pageSize = dto.pageSize
    const page = Math.min(Math.max(1, dto.page), Math.max(1, Math.ceil(total / pageSize)))
    const items = total
      ? await this.materials.find({
          where,
          order: { createdAt: 'DESC', id: 'DESC' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        })
      : []

    return {
      items: items.map(item => this.toListItem(item)),
      total,
      allTotal,
      page,
      pageSize,
    }
  }

  /**
   * 多文件上传：逐文件校验并返回明细。
   * 成功记录倒序入库，使列表（created_at DESC）按用户选择顺序展示。
   */
  async upload(drugId: string, parts: AsyncIterable<MultipartFile>, userId: number) {
    const drug = await this.requireDrugForMaterials(drugId)
    // 资料归属跟随药品，不跟随上传人：同一药品的资料对所有账号一致
    const { tenantId } = drug

    const results: MaterialUploadResult[] = []
    const pending: Array<{ row: Partial<PharmacyMaterialEntity>, result: MaterialUploadResult }> = []
    const batchKeys = new Set<string>()

    try {
      for await (const part of parts) {
        if (part.type !== 'file')
          continue

        const name = normalizeFileName(part.filename)
        const result: MaterialUploadResult = { name, status: 'failed' }
        results.push(result)

        const extension = extname(name).toLowerCase()
        if (!MATERIAL_EXTENSIONS.has(extension)) {
          result.reason = '仅支持 PDF、JPG、JPEG、PNG、DOC、DOCX、XLS、XLSX 文件'
          await drain(part.file)
          continue
        }

        // throwFileSizeLimit=false：超限文件截断后继续解析后续文件，由 truncated 判定
        const buffer = await part.toBuffer()
        if (part.file.truncated) {
          result.reason = '单文件上限 20 MB'
          continue
        }
        if (buffer.length === 0) {
          result.reason = '文件为空'
          continue
        }
        if (!sniffMaterialContent(buffer, extension)) {
          result.reason = '文件内容与扩展名不符'
          continue
        }

        const sizeBytes = buffer.length
        const duplicateKey = `${name}\u0000${sizeBytes}`
        if (batchKeys.has(duplicateKey)) {
          result.status = 'skipped'
          result.reason = '已存在，跳过重复文件'
          continue
        }
        const duplicated = await this.materials.count({
          where: { tenantId, drugId, name, sizeBytes, deletedAt: IsNull() },
        })
        batchKeys.add(duplicateKey)
        if (duplicated > 0) {
          result.status = 'skipped'
          result.reason = '已存在，跳过重复文件'
          continue
        }

        const objectKey = this.materialObjectKey(tenantId, drugId, extension)
        try {
          await this.minio.put(objectKey, buffer, sizeBytes, {
            userMetadata: { 'uploader-id': String(userId), 'drug-id': drugId },
            contentType: materialMimeOf(extension),
            ifNoneMatch: '*',
          })
        }
        catch {
          result.reason = '服务不可用，资料未能保存'
          continue
        }

        pending.push({
          row: {
            tenantId,
            drugId,
            name,
            extension,
            mimeType: materialMimeOf(extension),
            sizeBytes,
            category: '',
            objectKey,
            checksumSha256: createHash('sha256').update(buffer).digest('hex'),
            uploadedBy: userId,
            deletedAt: null,
            deletedBy: null,
          },
          result,
        })
      }
    }
    catch (error) {
      results.push({
        name: '',
        status: 'failed',
        reason: multipartErrorReason(error),
      })
    }

    if (results.length === 0)
      throw new BadRequestException('缺少上传文件')

    for (const { row, result } of pending.reverse()) {
      try {
        const saved = await this.materials.save(this.materials.create(row))
        result.status = 'added'
        result.id = saved.id
      }
      catch (error) {
        // 并发下同名同大小可能撞上部分唯一索引，按重复文件处理
        const duplicated = isUniqueViolation(error)
        result.status = duplicated ? 'skipped' : 'failed'
        result.reason = duplicated ? '已存在，跳过重复文件' : '资料保存失败，请稍后重试'
        if (row.objectKey)
          await this.minio.remove(row.objectKey).catch(() => {})
      }
    }

    const added = results.filter(item => item.status === 'added').length
    const skipped = results.filter(item => item.status === 'skipped').length
    const failed = results.filter(item => item.status === 'failed').length

    this.audit(userId, 'upload', 'pharmacy-drug', drugId, drug.name, {
      summary: `上传「${drug.name}」资料：成功 ${added} 份，跳过 ${skipped} 份，失败 ${failed} 份`,
      detail: { drugId, added, skipped, failed },
    })

    return { results, added, skipped, failed }
  }

  async updateCategory(drugId: string, id: number, dto: UpdatePharmacyMaterialDto, userId: number) {
    const material = await this.requireMaterial(drugId, id)
    if (material.category !== dto.category) {
      const previous = material.category
      material.category = dto.category
      await this.materials.save(material)
      this.audit(userId, 'update', 'pharmacy-material', String(id), material.name, {
        summary: `修改资料分类：${material.name}（${previous || '未分类'} → ${dto.category || '未分类'}）`,
        detail: { drugId: material.drugId, from: previous, to: dto.category },
      })
    }
    return this.toListItem(material)
  }

  async remove(drugId: string, id: number, userId: number) {
    const material = await this.requireMaterial(drugId, id)
    const affected = await this.materials.update(
      { id, drugId, deletedAt: IsNull() },
      { deletedAt: new Date(), deletedBy: userId },
    )
    if (!affected.affected)
      throw new NotFoundException('资料不存在或已被删除')
    this.audit(userId, 'delete', 'pharmacy-material', String(id), material.name, {
      summary: `删除资料：${material.name}`,
      detail: { drugId: material.drugId },
    })
    return { id }
  }

  async batchRemove(drugId: string, dto: MaterialIdsDto, userId: number) {
    await this.requireDrugForMaterials(drugId)
    const ids = [...new Set(dto.ids)]
    const rows = await this.materials.find({
      where: { id: In(ids), drugId, deletedAt: IsNull() },
    })
    const affected = await this.materials.update(
      { id: In(ids), drugId, deletedAt: IsNull() },
      { deletedAt: new Date(), deletedBy: userId },
    )
    const deleted = affected.affected ?? 0
    if (deleted > 0 && rows.length > 0) {
      const drugId = rows[0].drugId
      const names = rows.map(row => row.name)
      this.audit(userId, 'delete', 'pharmacy-drug', drugId, rows[0].name, {
        summary: `批量删除 ${deleted} 份资料：${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}`,
        detail: { drugId, materialIds: rows.map(row => row.id) },
      })
    }
    return { deleted, missing: ids.length - deleted }
  }

  /** 单份下载：由后端代理流式返回，避免暴露对象存储地址 */
  async openDownload(drugId: string, id: number, userId: number): Promise<MaterialDownload> {
    const material = await this.requireMaterial(drugId, id)
    const stat = await this.minio.tryStat(material.objectKey)
    if (!stat)
      throw new NotFoundException('资料原文件已失效，请重新上传后再下载')
    try {
      const stream = await this.minio.getObject(material.objectKey)
      this.audit(userId, 'download', 'pharmacy-material', String(id), material.name, {
        summary: `下载资料：${material.name}`,
        detail: { drugId: material.drugId },
      })
      return {
        stream,
        name: material.name,
        mimeType: material.mimeType,
        size: stat.size,
      }
    }
    catch {
      throw new NotFoundException('资料原文件已失效，请重新上传后再下载')
    }
  }

  /**
   * 预览元信息：返回同源预览地址（PDF/图片），Word/Excel 不支持在线预览。
   * 地址由前端带鉴权 fetch 后转为 Blob URL，不能直接作为 iframe src（token 无法随 iframe 传递）。
   */
  async preview(drugId: string, id: number) {
    const material = await this.requireMaterial(drugId, id)
    if (!MATERIAL_PREVIEW_EXTENSIONS.has(material.extension))
      throw new BadRequestException('该格式暂不支持在线预览，请下载后查看')
    const stat = await this.minio.tryStat(material.objectKey)
    if (!stat)
      throw new NotFoundException('资料原文件已失效，请重新上传后再预览')
    return {
      id: material.id,
      name: material.name,
      kind: material.extension === '.pdf' ? 'pdf' : 'image',
      url: `/api/pharmacy-agent/drugs/${encodeURIComponent(material.drugId)}/materials/${material.id}/preview/file`,
    }
  }

  /** 预览原文件：同源流式返回，浏览器不直连对象存储，避免局域网预签名地址不可达 */
  async openPreviewFile(drugId: string, id: number, userId: number): Promise<MaterialDownload> {
    const material = await this.requireMaterial(drugId, id)
    if (!MATERIAL_PREVIEW_EXTENSIONS.has(material.extension))
      throw new BadRequestException('该格式暂不支持在线预览，请下载后查看')
    const stat = await this.minio.tryStat(material.objectKey)
    if (!stat)
      throw new NotFoundException('资料原文件已失效，请重新上传后再预览')
    try {
      const stream = await this.minio.getObject(material.objectKey)
      this.audit(userId, 'preview', 'pharmacy-material', String(id), material.name, {
        summary: `预览资料：${material.name}`,
        detail: { drugId: material.drugId },
      })
      return {
        stream,
        name: material.name,
        mimeType: materialMimeOf(material.extension),
        size: stat.size,
      }
    }
    catch {
      throw new NotFoundException('资料原文件已失效，请重新上传后再预览')
    }
  }

  /** 批量下载预检：确认药品、可用文件与包内重名，打包阶段只负责流式写 ZIP */
  async prepareBatchDownload(drugId: string, dto: MaterialIdsDto, userId: number): Promise<MaterialZipDownload> {
    const drug = await this.requireDrugForMaterials(drugId)
    const ids = [...new Set(dto.ids)]
    const rows = await this.materials.find({
      where: { id: In(ids), drugId, deletedAt: IsNull() },
    })
    const byId = new Map(rows.map(row => [row.id, row]))
    const ordered = ids.map(id => byId.get(id)).filter((row): row is PharmacyMaterialEntity => !!row)
    if (ordered.length === 0)
      throw new BadRequestException('资料原文件已失效，请重新上传后再下载')
    const entries: ZipSourceEntry[] = []
    const usedNames = new Set<string>()
    let totalBytes = 0

    for (const row of ordered) {
      const stat = await this.minio.tryStat(row.objectKey)
      if (!stat)
        continue
      totalBytes += stat.size
      if (totalBytes > MATERIAL_ZIP_MAX_BYTES)
        throw new BadRequestException('单次批量下载不超过 200 MB，请分批下载')
      entries.push({
        name: uniqueEntryName(zipEntryName(row.name), usedNames),
        size: stat.size,
        open: () => this.minio.getObject(row.objectKey),
      })
    }

    if (entries.length === 0)
      throw new BadRequestException('资料原文件已失效，请重新上传后再下载')

    const skipped = ordered.length - entries.length
    this.audit(userId, 'download', 'pharmacy-drug', drugId, drug?.name || drugId, {
      summary: `批量下载 ${entries.length} 份资料${skipped ? `，跳过失效 ${skipped} 份` : ''}`,
      detail: { drugId, materialIds: ordered.map(row => row.id), skipped },
    })

    return {
      entries,
      fileName: `${safeFileStem(drug?.name || '药品')}-资料-${shanghaiStamp()}.zip`,
      skipped,
    }
  }

  /**
   * 资料管理入口：按 id 取药品（不限识别状态，未识别药品的原文件/图片同样可维护）。
   * 不按租户过滤 —— 药品台账是组织内共享的（与 DrugService.requireDrug 同口径：同 id 多行取最早创建的那行），
   * 资料跟随药品归属，不再由登录人的 user:<uid> 决定可见性。
   */
  private async requireDrugForMaterials(drugId: string): Promise<PharmacyDrugEntity> {
    const drug = await this.drugs.findOne({
      where: { id: drugId, deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    })
    if (!drug)
      throw new NotFoundException('药品不存在或已被移除')
    return drug
  }

  /** 资料归属校验：资料必须属于路径上的药品，避免拿别的 drugId 访问不属于该药品的资料 */
  private async requireMaterial(drugId: string, id: number): Promise<PharmacyMaterialEntity> {
    const material = await this.materials.findOne({
      where: { id, drugId, deletedAt: IsNull() },
    })
    if (!material)
      throw new NotFoundException('资料不存在或已被删除')
    return material
  }

  /** 资料审计复用平台操作日志（6.4）；写入失败只记服务端日志，不阻断资料操作 */
  private audit(
    operatorId: number,
    action: 'upload' | 'update' | 'delete' | 'download' | 'preview',
    targetType: 'pharmacy-drug' | 'pharmacy-material',
    targetId: string,
    targetName: string,
    content: { summary: string, detail?: Record<string, any> },
  ) {
    void this.operationLog.create({
      operatorId,
      module: 'pharmacy',
      action,
      targetType,
      targetId,
      targetName: (targetName || targetId).slice(0, 200),
      summary: content.summary.slice(0, 500),
      detail: content.detail,
    }).catch(() => {})
  }

  private materialObjectKey(tenantId: string, drugId: string, extension: string): string {
    const safeTenant = tenantId.replace(/[^\w-]/g, '_')
    const safeDrug = drugId.replace(/[^\w-]/g, '_')
    return `netdisk/pharmacy/materials/${safeTenant}/${safeDrug}/${randomUUID()}${extension}`
  }

  private toListItem(row: PharmacyMaterialEntity) {
    return {
      id: row.id,
      name: row.name,
      size: row.sizeBytes,
      category: row.category,
      uploadedAt: row.createdAt.toISOString(),
    }
  }
}

function likePattern(keyword: string): string {
  return `%${keyword.replace(/[\\%_]/g, '\\$&')}%`
}

function normalizeFileName(raw: string): string {
  const name = basename(String(raw || ''))
  const cleaned = [...name]
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0
      return code > 0x1F && code !== 0x7F
    })
    .join('')
  return cleaned.trim().slice(0, 400)
}

function zipEntryName(name: string): string {
  return normalizeFileName(name) || 'file'
}

/** 同名不同大小：在扩展名前追加 (2)、(3)…（R-12） */
function uniqueEntryName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name)
    return name
  }
  const extension = extname(name)
  const stem = name.slice(0, name.length - extension.length)
  let index = 2
  let candidate = `${stem}(${index})${extension}`
  while (used.has(candidate)) {
    index += 1
    candidate = `${stem}(${index})${extension}`
  }
  used.add(candidate)
  return candidate
}

function safeFileStem(name: string): string {
  const value = name.replace(/[\\/:*?"<>|\r\n]/g, '_').trim()
  return value.slice(0, 80) || '药品'
}

function shanghaiStamp(date = new Date()): string {
  const parts = Object.fromEntries(
    shanghaiFormat.formatToParts(date).map(part => [part.type, part.value]),
  ) as Record<string, string>
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}`
}

async function drain(stream: Readable): Promise<void> {
  for await (const _chunk of stream) {
    // 读取并丢弃，保证 multipart 解析器能继续处理后续文件
  }
}

function multipartErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (/file.*too large/i.test(message) || /fileSize/i.test(message))
    return '单文件上限 20 MB'
  if (/files limit/i.test(message))
    return '一次上传的文件数量超出上限'
  return '文件读取失败'
}

function isUniqueViolation(error: unknown): boolean {
  const value = error as { code?: string, driverError?: { code?: string } }
  return (value?.driverError?.code ?? value?.code) === '23505'
}
