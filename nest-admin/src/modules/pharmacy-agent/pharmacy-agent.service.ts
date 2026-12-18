import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'

import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { PiResourceGrant, PiResourceService } from '~/modules/pi-workflows/pi-resource.service'
import { assertPiWorkflowAllowed } from '~/modules/pi-workflows/pi-rollout'
import { PiRunEventEntity } from '~/modules/pi-workflows/pi-run-event.entity'
import { PiRunEntity, PiRunStatus } from '~/modules/pi-workflows/pi-run.entity'
import { PiWorkflowService } from '~/modules/pi-workflows/pi-workflow.service'

import { PrescriptionEntity } from './prescription.entity'

/** 与 pi_resources / tool-ocr 一致的单文件上限 */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024

/** OCR 可解析的输入类型（与 tool-ocr 支持清单一致） */
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf'])

const WORKFLOW_NAME = 'pharmacy-prescription'

/** 药单 OCR 使用的工具名（与任务提示词引用一致） */
const OCR_TOOL_NAME = 'mcp__tool-ocr__parse_document'

@Injectable()
export class PharmacyAgentService {
  constructor(
    @InjectRepository(PrescriptionEntity) private readonly prescriptions: Repository<PrescriptionEntity>,
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    @InjectRepository(PiRunEventEntity) private readonly runEvents: Repository<PiRunEventEntity>,
    private readonly minio: MinioService,
    private readonly resources: PiResourceService,
    private readonly workflows: PiWorkflowService,
  ) {}

  /**
   * 提交一次药单识别：
   *   校验图片 → MinIO(netdisk/pharmacy/用户域) → pi_resources 登记
   *   → 提交 pharmacy-prescription 工作流运行 → 写业务台账。
   * 幂等：idempotency_key 透传给 PI 提交链路，重复提交复用同一次运行；
   * 台账按 run_id 唯一兜底（并发重复时第二个 insert 会失败回滚整个事务）。
   */
  async create(file: { buffer: Buffer, fileName: string, mimetype: string }, idempotencyKey: string, userId: number) {
    assertPiWorkflowAllowed(WORKFLOW_NAME)
    const buffer = file.buffer
    if (buffer.length === 0)
      throw new BadRequestException('上传文件为空')
    if (buffer.length > MAX_IMAGE_BYTES)
      throw new BadRequestException('图片超过 2 MiB 上限，请压缩后重新上传')

    const extension = extname(file.fileName || '').toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(extension))
      throw new BadRequestException(`不支持的文件类型 ${extension || '(无扩展名)'}，仅支持 png/jpg/jpeg/webp/pdf`)

    const objectKey = `netdisk/pharmacy/${userId}/${randomUUID()}${extension}`
    await this.minio.put(objectKey, buffer, buffer.length, {
      userMetadata: { 'uploader-id': String(userId), 'pharmacy-prescription': 'true' },
      contentType: file.mimetype,
      ifNoneMatch: '*',
    })

    const grant: PiResourceGrant = await this.resources.register(objectKey, userId)

    const task = [
      '识别药单图片，抽取全部药品条目。',
      `图片对象键：${objectKey}`,
      `原图文件名：${file.fileName || extension.slice(1) || 'image'}`,
      '先调用 mcp__tool-ocr__parse_document 工具（object_key 参数使用上面的对象键）获取 OCR 文本，再按工作流要求抽取并提交结果。',
    ].join('\n')

    const run = await this.workflows.submit({
      workflow: WORKFLOW_NAME,
      task,
      idempotency_key: idempotencyKey,
      resource_ids: [grant.id],
    }, userId)

    const record = await this.prescriptions.save(this.prescriptions.create({
      runId: run.id,
      resourceId: grant.id,
      objectKey,
      fileName: file.fileName.slice(0, 400),
      status: 'running',
      createdBy: userId,
    }))

    return { id: record.id, runId: record.runId, status: record.status }
  }

  /** 历史列表（懒回填 running 记录的终态快照） */
  async paginate(userId: number, page: number, pageSize: number) {
    const [items, total] = await this.prescriptions.findAndCount({
      where: { createdBy: userId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    })

    const runningIds = items.filter(item => ['running', 'queued', 'interrupted', 'recovering'].includes(item.status)).map(item => item.runId)
    if (runningIds.length > 0) {
      const runs = await this.runs.find({ where: { id: In(runningIds) } })
      const byId = new Map(runs.map(run => [run.id, run]))
      const changed: PrescriptionEntity[] = []
      for (const item of items) {
        const run = byId.get(item.runId)
        if (run && this.applyRunSnapshot(item, run))
          changed.push(item)
      }
      if (changed.length > 0)
        await this.prescriptions.save(changed)
    }

    return { items, total, page, pageSize }
  }

  /** 详情：台账 + 运行实时状态 + 结果 + 原图预签名 URL */
  async detail(id: number, userId: number) {
    const record = await this.prescriptions.findOne({ where: { id, createdBy: userId } })
    if (!record)
      throw new NotFoundException('识别记录不存在')

    const run = await this.runs.findOne({ where: { id: record.runId } })
    let changed = false
    if (run)
      changed = this.applyRunSnapshot(record, run)
    if (changed)
      await this.prescriptions.save(record)

    return {
      id: record.id,
      runId: record.runId,
      fileName: record.fileName,
      objectKey: record.objectKey,
      status: record.status,
      itemCount: record.itemCount,
      result: record.status === 'running' ? (run?.result ?? null) : record.result,
      rawText: await this.loadOcrText(record.runId),
      error: record.status === 'running' ? (run?.error ?? null) : record.error,
      run: run
        ? { status: run.status, error: run.error, createdAt: run.createdAt }
        : null,
      imageUrl: await this.minio.getDownloadUrl(record.objectKey),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      recovery: run ? this.workflows.recoveryView(run) : null,
    }
  }

  /** 从运行事件中提取 OCR 工具返回的原文（tool_proxy 事件由控制面代理时记录） */
  async resume(id: number, userId: number, requestId: string) {
    const record = await this.prescriptions.findOne({ where: { id, createdBy: userId } })
    if (!record)
      throw new NotFoundException('识别记录不存在')
    const run = await this.workflows.resume(record.runId, userId, requestId)
    this.applyRunSnapshot(record, run)
    await this.prescriptions.save(record)
    return { id, runId: run.id, status: record.status, recovery: run.recovery }
  }

  async retryDelivery(id: number, userId: number, requestId: string) {
    const record = await this.prescriptions.findOne({ where: { id, createdBy: userId } })
    if (!record)
      throw new NotFoundException('识别记录不存在')
    return this.workflows.retryDelivery(record.runId, userId, requestId)
  }

  private async loadOcrText(runId: string): Promise<string> {
    const events = await this.runEvents.find({
      where: { runId, type: 'tool_proxy' },
      order: { id: 'DESC' },
      take: 10,
    })
    for (const event of events) {
      const payload = event.payload as { tool?: string, resultText?: unknown } | null
      if (payload?.tool === OCR_TOOL_NAME && typeof payload.resultText === 'string' && payload.resultText !== '')
        return payload.resultText
    }
    return ''
  }

  /** 终态快照回填：succeeded 写结果，failed/cancelled 写原因。返回是否有变更。 */
  private applyRunSnapshot(record: PrescriptionEntity, run: PiRunEntity): boolean {
    if (!['running', 'queued', 'interrupted', 'recovering'].includes(record.status))
      return false
    if ([PiRunStatus.INTERRUPTED, PiRunStatus.RECOVERING, PiRunStatus.RUNNING].includes(run.status) && record.status !== run.status) {
      record.status = run.status
      record.error = run.status === PiRunStatus.INTERRUPTED ? '执行已中断，可核对后继续' : null
      return true
    }
    if (run.status === PiRunStatus.SUCCEEDED) {
      record.status = 'succeeded'
      record.result = run.result as Record<string, unknown> | null
      // report_result 固定 schema 为 {summary, findings[], artifacts[]}；
      // 药房结果以 findings 数组返回（每项为结构化 JSON 对象或文字描述）。
      const findings = (run.result as { findings?: unknown } | null)?.findings
      record.itemCount = Array.isArray(findings) ? findings.length : null
      record.error = null
      return true
    }
    if (run.status === PiRunStatus.FAILED || run.status === PiRunStatus.CANCELLED) {
      record.status = run.status
      record.error = run.error
      return true
    }
    return false
  }
}
