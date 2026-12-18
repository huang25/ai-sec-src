import type {
  CreateRuleDto,
  CreateTeachingTaskDto,
  ExportTaskDto,
  ListOperationLogsDto,
  ListTeachingTasksDto,
  StartTaskDto,
  UpdateTeachingTaskDto,
} from './teaching-agent.dto'
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { In, Repository } from 'typeorm'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { PiResourceGrant, PiResourceService } from '~/modules/pi-workflows/pi-resource.service'
import { PiRunEntity, PiRunStatus } from '~/modules/pi-workflows/pi-run.entity'

import { PiWorkflowService } from '~/modules/pi-workflows/pi-workflow.service'
import { UserService } from '~/modules/user/user.service'
import { transcriptTxtKeyForBusiness } from '../pi-tools/artifact-paths'
import { TeachingOperationLogEntity } from './teaching-operation-log.entity'
import { TeachingRuleEntity } from './teaching-rule.entity'
import { TeachingTaskEntity } from './teaching-task.entity'

/** 音视频单文件上限 500 MiB（课堂录像通常较大） */
const MAX_MEDIA_BYTES = 500 * 1024 * 1024

/** 允许的视频扩展名（AI课程评测仅支持视频） */
const ALLOWED_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mov',
])

/** PI 工作流名称 */
const WORKFLOW_NAME = 'AI-COURSE'

/** 本业务在工具域产物目录下的 scope 标识（提示词中告知模型，工具层按它归档产物） */
const BUSINESS_SCOPE = 'teaching'

/** 业务时区：筛选日期按北京时间自然日解释 */
const BUSINESS_TZ_OFFSET = '+08:00'

/**
 * 把前端传来的日期字符串换算成北京时间自然日的起点。
 *
 * 前端只传 `YYYY-MM-DD`（DatePicker 的 value-format），直接 `new Date('2026-11-08')`
 * 会被按 UTC 零点解析，等于北京时间当天 08:00，导致「选当天查不到数据」。
 * 这里显式补 +08:00，保证取到北京时间 00:00:00。
 *
 * 若传入已带时间或时区的完整字符串（如 `2026-11-08T09:30:00+08:00`），则原样解析，
 * 便于其他调用方按精确时刻筛选。
 */
function parseDayStart(value: string): Date | null {
  const date = value.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return null
  // 已带时间/时区的入参按原值解析，只有纯日期才按北京时间零点补齐
  if (value.length > 10) {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(`${date}T00:00:00${BUSINESS_TZ_OFFSET}`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** 把前端传来的日期字符串换算成北京时间自然日的终点（当天 23:59:59.999） */
function parseDayEnd(value: string): Date | null {
  const date = value.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return null
  if (value.length > 10) {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(`${date}T23:59:59.999${BUSINESS_TZ_OFFSET}`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** 内置评测规则定义（与前端 classroom-evaluation.mjs / teaching-rule-model.ts 一致） */
const BUILTIN_RULES = [
  { id: 'record', name: '精品课综合评测', weights: [10, 10, 15, 15, 15, 15, 10, 10] },
  { id: 'observation', name: '教学过程重点评测', weights: [10, 10, 20, 25, 10, 10, 10, 5] },
  { id: 'summary', name: '教学资源重点评测', weights: [10, 10, 10, 10, 15, 20, 15, 10] },
]

/** 内置规则的八项指标与四大分组（顺序与 weights 一一对应，与前端一致） */
const BUILTIN_INDICATORS = [
  { name: '教学目标科学合理', group: '目标内容' },
  { name: '教学内容组织科学', group: '目标内容' },
  { name: '教学环节流畅紧凑', group: '教学过程' },
  { name: '教学方法策略适切', group: '教学过程' },
  { name: '信息技术融合有效', group: '教学过程' },
  { name: '教学设计明确恰当', group: '教学资源' },
  { name: '作业练习规范科学', group: '教学资源' },
  { name: '资源完整与摄制规范', group: '技术规范' },
]

/** 学段→年级映射（与前端 teaching-report.mjs 一致） */
const SCHOOL_STAGES: Record<string, string[]> = {
  小学: ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
  初中: ['七年级', '八年级', '九年级'],
  高中: ['高一年级', '高二年级', '高三年级'],
  其他: ['其他'],
}

@Injectable()
export class TeachingAgentService {
  constructor(
    @InjectRepository(TeachingTaskEntity) private readonly tasks: Repository<TeachingTaskEntity>,
    @InjectRepository(TeachingRuleEntity) private readonly rules: Repository<TeachingRuleEntity>,
    @InjectRepository(TeachingOperationLogEntity) private readonly opLogs: Repository<TeachingOperationLogEntity>,
    @InjectRepository(PiRunEntity) private readonly runs: Repository<PiRunEntity>,
    private readonly minio: MinioService,
    private readonly resources: PiResourceService,
    private readonly workflows: PiWorkflowService,
    private readonly users: UserService,
  ) {}

  // ---------------------------------------------------------------------------
  // 任务创建（两步：先上传音视频 → 后 JSON 提交建任务）
  // ---------------------------------------------------------------------------

  /**
   * 第一步：上传课堂音视频，仅校验 + MinIO 落盘。
   *
   * 不登记 pi_resources、不提交工作流，耗时仅网络传输；返回 objectKey 供第二步引用。
   */
  async uploadMedia(
    file: { buffer: Buffer, fileName: string, mimetype: string },
    userId: number,
  ) {
    const buffer = file.buffer
    if (buffer.length === 0)
      throw new BadRequestException('上传文件为空')
    if (buffer.length > MAX_MEDIA_BYTES)
      throw new BadRequestException('文件超过 500 MiB 上限')

    const extension = extname(file.fileName || '').toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      throw new BadRequestException(
        `不支持的文件类型 ${extension || '(无扩展名)'}，仅支持 mp4/webm/mov 视频`,
      )
    }

    const mediaType = 'video'
    const objectKey = `netdisk/teaching/${userId}/${randomUUID()}${extension}`

    await this.minio.put(objectKey, buffer, buffer.length, {
      userMetadata: { 'uploader-id': String(userId), 'teaching-agent': 'true' },
      contentType: file.mimetype,
      ifNoneMatch: '*',
    })

    const fileSizeLabel = buffer.length < 1024 * 1024
      ? `${Math.max(1, Math.round(buffer.length / 1024))} KB`
      : `${(buffer.length / 1024 / 1024).toFixed(1)} MB`

    return { objectKey, fileName: file.fileName, mediaType, fileSize: fileSizeLabel, size: buffer.length }
  }

  /**
   * 第二步：创建测评任务（文件已由第一步落盘）。
   *
   * 流程：校验 objectKey 存在 → pi_resources 登记 → 需要审核时仅置为待测评，
   * 否则立即提交 AI-COURSE 工作流 → 写 teaching_tasks 台账。
   *
   * 待审核任务不预提交工作流：否则管理员点「开始测评」会再提交一次，
   * 同一个文件被并行分析两遍，且首个 run 的结果会覆盖后续结果。
   *
   * 幂等：idempotency_key 透传给 PI 提交链路，重复提交同一个 key 返回原 run。
   */
  async createTask(dto: CreateTeachingTaskDto, userId: number, canEvaluate = false) {
    // 回读对象确认存在（第一步落盘的对象）
    const stat = await this.minio.tryStat(dto.object_key)
    if (!stat)
      throw new BadRequestException('视频文件不存在或已失效，请重新上传')

    const requiresReview = !canEvaluate || !!dto.requires_review
    const resource: PiResourceGrant = await this.resources.register(dto.object_key, userId)

    const extension = extname(dto.object_key).toLowerCase()
    const mediaType = 'video'
    const fileName = dto.object_key.split('/').pop() || ''
    const sizeLabel = stat.size < 1024 * 1024
      ? `${Math.max(1, Math.round(stat.size / 1024))} KB`
      : `${(stat.size / 1024 / 1024).toFixed(1)} MB`

    // 先落库拿 task.id：工具归档需要它作为 business_id（先建后提，
    // 待审核场景 runId 为空，启动测评时 resubmit 用同一套提示词）
    const saved = await this.tasks.save(this.tasks.create({
      runId: null,
      resourceId: resource.id,
      objectKey: dto.object_key,
      title: dto.course,
      course: dto.course,
      teacher: dto.teacher,
      subject: dto.subject,
      stage: dto.stage || '',
      grade: dto.grade || '',
      classroom: dto.classroom || '',
      teachingDate: dto.teaching_date ? new Date(dto.teaching_date) : null,
      mediaType,
      fileName: (dto.file_name || fileName).slice(0, 400),
      fileSize: sizeLabel,
      duration: dto.duration || '待解析',
      templateId: dto.template_id || 'record',
      ruleSnapshot: dto.rule_snapshot ?? null,
      transcriptionStatus: 'queued',
      transcriptTxtKey: null,
      frames: [],
      status: requiresReview ? 'awaiting_review' : 'queued',
      report: null,
      error: null,
      awaitingReview: requiresReview,
      createdBy: userId,
    }))

    // 构造 PI 工作流任务提示词（含业务归属标识）
    const taskPrompt = this.buildTaskPrompt({
      objectKey: dto.object_key,
      fileName,
      course: dto.course,
      teacher: dto.teacher,
      subject: dto.subject,
      templateId: dto.template_id || 'record',
      ruleSnapshot: dto.rule_snapshot ?? null,
      businessId: String(saved.id),
    })

    // 不需审核：直接提交工作流并回写 runId
    const run = requiresReview
      ? null
      : await this.workflows.submit({
          workflow: WORKFLOW_NAME,
          task: taskPrompt,
          idempotency_key: dto.idempotency_key,
          resource_ids: [resource.id],
          // 课程评测的转写/抽帧产物需要随任务导出（工作流日志可下载）；
          // 是否真正开启仍由工作流定义的 allowOutputExport 把关（见 pi-workflow.service 双重校验）。
          allow_output_export: true,
        }, userId)

    if (run)
      await this.tasks.update(saved.id, { runId: run.id })
    const task = { ...saved, runId: run?.id ?? null }

    // 记录操作日志
    await this.recordOperation({
      type: '上传课程',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: dto.course,
      targetId: String(task.id),
      targets: [{ id: task.id, name: dto.course }],
    })

    return { id: task.id, runId: task.runId, status: task.status }
  }

  // ---------------------------------------------------------------------------
  // 任务列表（分页+筛选，懒回填进行中记录）
  // ---------------------------------------------------------------------------

  /**
   * 任务列表。
   *
   * 普通用户只看自己上传的任务；管理员可见所有用户的任务。
   */
  async listTasks(userId: number, dto: ListTeachingTasksDto, isAdmin = false) {
    const qb = this.tasks
      .createQueryBuilder('t')
      .orderBy('t.createdAt', 'DESC')
      .skip((dto.page - 1) * dto.pageSize)
      .take(dto.pageSize)

    if (isAdmin)
      qb.where('1=1')
    else
      qb.where('t.created_by = :userId', { userId })

    if (dto.query)
      qb.andWhere('(t.title ILIKE :q OR t.course ILIKE :q OR t.teacher ILIKE :q)', { q: `%${dto.query}%` })
    if (dto.teacher)
      qb.andWhere('t.teacher = :teacher', { teacher: dto.teacher })
    if (dto.status)
      qb.andWhere('t.status = :status', { status: dto.status })
    if (dto.stage)
      qb.andWhere('t.stage = :stage', { stage: dto.stage })
    if (dto.grade)
      qb.andWhere('t.grade = :grade', { grade: dto.grade })
    if (dto.subject)
      qb.andWhere('t.subject = :subject', { subject: dto.subject })
    if (dto.start) {
      const start = parseDayStart(dto.start)
      if (start)
        qb.andWhere('t.created_at >= :start', { start })
    }
    if (dto.end) {
      const end = parseDayEnd(dto.end)
      if (end)
        qb.andWhere('t.created_at <= :end', { end })
    }

    const [items, total] = await qb.getManyAndCount()

    // 列表与详情使用同一份运行快照，同时返回继续测评所需的状态。
    const runIds = items
      .filter(t => t.runId)
      .map(t => t.runId!) as string[]
    const runs = runIds.length ? await this.runs.find({ where: { id: In(runIds) } }) : []
    const byId = new Map(runs.map(r => [r.id, r]))
    const changed: TeachingTaskEntity[] = []
    for (const item of items) {
      if (await this.applyRunSnapshot(item, byId.get(item.runId!) ?? null))
        changed.push(item)
    }
    if (changed.length > 0)
      await this.tasks.save(changed)

    return {
      items: items.map(item => ({ ...item, recovery: this.workflows.recoveryView(byId.get(item.runId!) ?? null) })),
      total,
      page: dto.page,
      pageSize: dto.pageSize,
    }
  }

  // ---------------------------------------------------------------------------
  // 任务详情（含 report + 运行状态 + 媒体 URL）
  // ---------------------------------------------------------------------------

  async getTaskDetail(id: number, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')

    if (!this.canAccess(task, userId, isAdmin))
      throw new ForbiddenException('无权访问该任务')

    // 懒回填
    const run = task.runId ? await this.runs.findOne({ where: { id: task.runId } }) : null
    if (await this.applyRunSnapshot(task, run))
      await this.tasks.save(task)

    let mediaUrl: string | null = null
    if (task.objectKey)
      mediaUrl = await this.minio.getDownloadUrl(task.objectKey)

    return {
      ...task,
      mediaUrl,
      recovery: this.workflows.recoveryView(run),
    }
  }

  // ---------------------------------------------------------------------------
  // 编辑任务信息
  // ---------------------------------------------------------------------------

  async updateTask(id: number, dto: UpdateTeachingTaskDto, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canOperate(task, 'edit', userId, isAdmin))
      throw new ForbiddenException('无权编辑课程信息，且任务进行中不可编辑')

    if (dto.title !== undefined)
      task.title = dto.title.slice(0, 200)
    if (dto.course !== undefined)
      task.course = dto.course.slice(0, 100)
    if (dto.teacher !== undefined)
      task.teacher = dto.teacher.slice(0, 50)
    if (dto.subject !== undefined)
      task.subject = dto.subject.slice(0, 40)
    if (dto.stage !== undefined) {
      if (!SCHOOL_STAGES[dto.stage])
        throw new BadRequestException(`学段必须是 ${Object.keys(SCHOOL_STAGES).join('/')} 之一`)
      task.stage = dto.stage
    }
    if (dto.grade !== undefined) {
      const validGrades = SCHOOL_STAGES[task.stage] || []
      if (task.stage && !validGrades.includes(dto.grade))
        throw new BadRequestException(`年级与学段 ${task.stage} 不匹配`)
      task.grade = dto.grade
    }
    if (dto.classroom !== undefined)
      task.classroom = dto.classroom.slice(0, 100)
    if (dto.teaching_date !== undefined)
      task.teachingDate = new Date(dto.teaching_date)

    // 时长补录：仅当现值为「待解析」（自动读取失败）时允许手动写入，
    // 已有自动值的任务不允许覆盖，避免人工误改真实时长。
    if (dto.duration !== undefined) {
      if (task.duration && task.duration !== '待解析') {
        throw new BadRequestException('该任务已有时长数据，无需手动补录')
      }
      if (this.durationToSeconds(dto.duration) <= 0)
        throw new BadRequestException('视频时长必须大于 0')
      task.duration = dto.duration
    }

    // 变更评测规则：仅「待评测」或「失败」状态可变更，进行中/已完成不允许。
    // 前端只传 template_id，后端从已发布规则库重新生成快照，保证快照与规则库一致。
    if (dto.template_id !== undefined) {
      if (!(task.status === 'awaiting_review' || task.status === 'failed'))
        throw new BadRequestException('仅待评测或失败状态可变更评测规则')
      const resolved = await this.resolveRuleSnapshot(dto.template_id)
      task.templateId = resolved.templateId
      task.ruleSnapshot = resolved.ruleSnapshot
    }

    await this.tasks.save(task)

    // 记录操作日志
    await this.recordOperation({
      type: '编辑信息',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: task.course,
      targetId: String(task.id),
      targets: [{ id: task.id, name: task.course }],
    })

    return { id: task.id }
  }

  // ---------------------------------------------------------------------------
  // 删除任务
  // ---------------------------------------------------------------------------

  async deleteTask(id: number, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canOperate(task, 'delete', userId, isAdmin))
      throw new ForbiddenException('无权删除该任务')

    // 删除 MinIO 中的音视频文件
    if (task.objectKey) {
      try {
        await this.minio.remove(task.objectKey)
      }
      catch {
        // 文件可能已被删除，忽略错误
      }
    }

    await this.tasks.delete(id)

    // 记录操作日志
    await this.recordOperation({
      type: '删除课程',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: task.course,
      targetId: String(id),
      targets: [{ id, name: task.course }],
    })

    return { id }
  }

  // ---------------------------------------------------------------------------
  // 启动测评（管理员审核后启动）
  // ---------------------------------------------------------------------------

  async startTask(id: number, _dto: StartTaskDto, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canOperate(task, 'evaluate', userId, isAdmin))
      throw new ForbiddenException('当前任务不可启动测评')

    task.awaitingReview = false
    await this.resubmit(task, userId)

    // 记录操作日志
    await this.recordOperation({
      type: '启动测评',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: task.course,
      targetId: String(task.id),
      targets: [{ id: task.id, name: task.course }],
    })

    return { id: task.id, status: task.status, runId: task.runId }
  }

  /**
   * 批量启动测评（管理员勾选多门待测评课程后一次启动）。
   *
   * 逐课校验 + 启动，互不影响：某门失败不阻断其余课程。
   * 只写一条「批量测评」日志（避免批量启动时逐课重复写「启动测评」日志），
   * targets 记录全部请求课程，detail 记录请求数/受理数/失败明细。
   */
  async batchStartTasks(ids: number[], userId: number, isAdmin: boolean) {
    if (!Array.isArray(ids) || ids.length === 0)
      throw new BadRequestException('请选择要启动的课程')

    const courses: Array<{ id: number, name: string }> = []
    const succeeded: Array<{ id: number, name: string }> = []
    const failures: Array<{ id: number, name: string, reason: string }> = []

    for (const id of ids) {
      const task = await this.tasks.findOne({ where: { id } })
      if (!task) {
        failures.push({ id, name: `#${id}`, reason: '任务不存在' })
        continue
      }
      courses.push({ id: task.id, name: task.course })
      if (!this.canOperate(task, 'evaluate', userId, isAdmin)) {
        failures.push({ id: task.id, name: task.course, reason: '当前任务不可启动测评' })
        continue
      }
      try {
        task.awaitingReview = false
        await this.resubmit(task, userId)
        succeeded.push({ id: task.id, name: task.course })
      }
      catch (e: any) {
        failures.push({ id: task.id, name: task.course, reason: e?.message || '启动失败' })
      }
    }

    // 记录操作日志：只写一条「批量测评」
    const requested = ids.length
    const received = succeeded.length
    const detail = failures.length
      ? `请求 ${requested} 门，受理 ${received} 门。失败明细：${failures.map(f => `「${f.name}」${f.reason}`).join('；')}`
      : `请求 ${requested} 门，受理 ${received} 门。`
    await this.recordOperation({
      type: '批量测评',
      createdBy: userId,
      result: failures.length ? 'failed' : 'success',
      scope: 'course',
      name: `批量测评启动 ${requested} 门`,
      targetId: null,
      targets: courses,
      detail,
    })

    return {
      requested: ids.length,
      started: succeeded.length,
      failed: failures.map(f => ({ id: f.id, name: f.name, reason: f.reason })),
    }
  }

  // ---------------------------------------------------------------------------
  // 重试失败任务
  // ---------------------------------------------------------------------------

  async resumeTask(id: number, requestId: string, actorId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task?.runId)
      throw new NotFoundException('任务或运行记录不存在')
    if (!this.canAccess(task, actorId, isAdmin))
      throw new ForbiddenException('无权继续该课程测评')
    const original = await this.runs.findOne({ where: { id: task.runId } })
    if (!original)
      throw new NotFoundException('原运行记录不存在')
    const run = await this.workflows.resume(original.id, original.userId, requestId, actorId)
    await this.applyRunSnapshot(task, run)
    await this.tasks.save(task)
    return { id: task.id, runId: run.id, status: task.status, recovery: run.recovery }
  }

  async retryDelivery(id: number, requestId: string, actorId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canAccess(task, actorId, isAdmin))
      throw new ForbiddenException('无权补交该课程测评附件')
    const original = task.runId ? await this.runs.findOne({ where: { id: task.runId } }) : null
    if (!original)
      throw new NotFoundException('原运行记录不存在')
    return this.workflows.retryDelivery(original.id, original.userId, requestId, actorId)
  }

  async retryTask(id: number, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canAccess(task, userId, isAdmin))
      throw new ForbiddenException('无权重试该任务')
    const run = task.runId ? await this.runs.findOne({ where: { id: task.runId } }) : null
    if (await this.applyRunSnapshot(task, run))
      await this.tasks.save(task)
    if (!this.canOperate(task, 'retry', userId, isAdmin))
      throw new ForbiddenException('无权重试该任务')

    if (run?.status === PiRunStatus.INTERRUPTED) {
      const stopped = await this.workflows.cancel(run.id, run.userId, userId)
      if (stopped.status !== PiRunStatus.CANCELLED)
        throw new ConflictException('原测评仍在处理中，请稍后重试')
      // 新提交失败时也保留可重试状态，避免课程仍显示为已中断。
      task.status = 'failed'
      task.error = '已结束原测评，可重新测评'
      await this.tasks.save(task)
    }
    await this.resubmit(task, userId)

    // 记录操作日志
    await this.recordOperation({
      type: '重新测评',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: task.course,
      targetId: String(task.id),
      targets: [{ id: task.id, name: task.course }],
    })

    return { id: task.id, status: task.status, runId: task.runId }
  }

  // ---------------------------------------------------------------------------
  // 评测规则列表（内置 + 自定义）
  // ---------------------------------------------------------------------------

  /**
   * 归一化 dimensions：过滤「缺 indicators / indicators 非数组」的畸形维度，
   * 同时剔除 shape 非法的条目。历史/手工写入的数据可能存在畸形结构，
   * 下发前收口，避免前端渲染时对 undefined 调 map 导致整个规则库白屏。
   */
  private normalizeDimensions(raw: unknown): Array<{ name: string, indicators: Array<{ name: string, score: number }> }> | null {
    if (!Array.isArray(raw))
      return null
    const dims = raw
      .filter((dim): dim is { name: unknown, indicators: unknown[] } =>
        !!dim && typeof dim === 'object' && Array.isArray((dim as { indicators?: unknown }).indicators))
      .map(dim => ({
        name: String((dim as { name?: unknown }).name ?? ''),
        indicators: (dim as { indicators: Array<{ name?: unknown, score?: unknown }> }).indicators.filter(item => !!item && typeof item === 'object').map(item => ({
          name: String(item.name ?? ''),
          score: Number(item.score) || 0,
        })),
      }))
      .filter(dim => dim.name !== '' && dim.indicators.length > 0)
    return dims.length > 0 ? dims : null
  }

  /**
   * 写端严格校验：system 模式必须提供完整、合法的维度/指标结构。
   * 除总量 100 外，还强制每个维度 name 非空、indicators 非空数组、
   * 每个指标 name 非空、score 为 0-100 的有限数值，杜绝 [[],[]] 等空壳结构入库。
   */
  private assertSystemRule(dimensions: CreateRuleDto['dimensions']): void {
    if (!Array.isArray(dimensions) || dimensions.length === 0)
      throw new BadRequestException('系统模式需提供至少一个维度')

    let total = 0
    dimensions.forEach((dim, di) => {
      if (!dim || typeof dim !== 'object' || Array.isArray(dim))
        throw new BadRequestException(`第 ${di + 1} 个维度格式非法`)
      const dname = typeof dim.name === 'string' ? dim.name.trim() : ''
      if (!dname)
        throw new BadRequestException(`第 ${di + 1} 个维度缺少名称`)
      if (!Array.isArray(dim.indicators) || dim.indicators.length === 0)
        throw new BadRequestException(`维度「${dname}」至少需要 1 个指标`)
      dim.indicators.forEach((item, ii) => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
          throw new BadRequestException(`维度「${dname}」第 ${ii + 1} 个指标格式非法`)
        const iname = typeof item.name === 'string' ? item.name.trim() : ''
        if (!iname)
          throw new BadRequestException(`维度「${dname}」第 ${ii + 1} 个指标缺少名称`)
        const score = Number(item.score)
        if (!Number.isFinite(score) || score < 0 || score > 100)
          throw new BadRequestException(`维度「${dname}」指标「${iname}」分值为 ${item.score}，须为 0-100 的数字`)
        total += score
      })
    })

    if (total !== 100)
      throw new BadRequestException(`各项指标分值之和必须为 100，当前为 ${total}`)
  }

  // ---------------------------------------------------------------------------
  // 评测规则列表
  // ---------------------------------------------------------------------------

  /**
   * 根据评测规则 ID 解析快照（供「编辑任务信息时变更规则」使用）。
   *
   * 支持内置规则（record/observation/summary）与自定义规则（custom-{id}）。
   * 只允许已发布规则；内置规则恒为已发布。返回快照结构与 listRules 一致，
   * 保证 buildTaskPrompt / renderRuleText 的渲染口径与上传时一致。
   */
  private async resolveRuleSnapshot(templateId: string): Promise<{
    templateId: string
    ruleSnapshot: Record<string, unknown> | null
  }> {
    // 1. 内置规则
    const builtin = BUILTIN_RULES.find(r => r.id === templateId)
    if (builtin) {
      return {
        templateId: builtin.id,
        ruleSnapshot: {
          id: builtin.id,
          code: builtin.id,
          name: builtin.name,
          mode: 'system',
          weights: builtin.weights,
          isBuiltin: true,
          custom: false,
          status: 'published',
        },
      }
    }

    // 2. 自定义规则
    if (templateId.startsWith('custom-')) {
      const numericId = Number.parseInt(templateId.replace('custom-', ''))
      if (Number.isNaN(numericId))
        throw new BadRequestException('规则 ID 格式错误')
      const rule = await this.rules.findOne({ where: { id: numericId } })
      if (!rule)
        throw new NotFoundException('评测规则不存在')
      if (rule.isBuiltin)
        throw new BadRequestException('内置规则不可直接引用')
      if (rule.status !== 'published')
        throw new BadRequestException('仅已发布规则可用于评测，请先发布该规则')
      return {
        templateId: `custom-${rule.id}`,
        ruleSnapshot: {
          id: `custom-${rule.id}`,
          name: rule.name,
          mode: rule.mode,
          dimensions: this.normalizeDimensions(rule.dimensions),
          text: rule.text,
          custom: true,
          isBuiltin: false,
          status: rule.status,
        },
      }
    }

    throw new BadRequestException('评测规则不存在')
  }

  async listRules(publishedOnly = false) {
    const all = await this.rules.find({
      order: { isBuiltin: 'DESC', createdAt: 'DESC' },
      ...(publishedOnly ? { where: { status: 'published' } } : {}),
    })
    return all.map(r => r.isBuiltin
      ? {
          id: r.code || r.id,
          code: r.code,
          name: r.name,
          mode: r.mode,
          dimensions: this.normalizeDimensions(r.dimensions),
          weights: BUILTIN_RULES.find(b => b.id === r.code)?.weights,
          isBuiltin: true,
          custom: false,
          status: 'published',
        }
      : {
          id: `custom-${r.id}`,
          name: r.name,
          mode: r.mode,
          dimensions: this.normalizeDimensions(r.dimensions),
          text: r.text,
          custom: true,
          isBuiltin: false,
          status: r.status || 'published',
        })
  }

  // ---------------------------------------------------------------------------
  // 新增自定义规则
  // ---------------------------------------------------------------------------

  async createRule(dto: CreateRuleDto, userId: number) {
    // 校验名称唯一
    const existing = await this.rules.findOne({ where: { name: dto.name } })
    if (existing)
      throw new BadRequestException('规则名称已存在')

    // 校验内置规则名称不重复
    if (BUILTIN_RULES.some(r => r.name === dto.name))
      throw new BadRequestException('规则名称与内置规则重复')

    const status = dto.status ?? 'published'

    // 发布态走强校验；草稿态允许未完成内容（仅存当前内容）
    if (status === 'published') {
      if (dto.mode === 'system') {
        this.assertSystemRule(dto.dimensions)
      }
      else if (dto.mode === 'text') {
        if (!dto.text?.trim())
          throw new BadRequestException('自定义文本模式需提供规则文本')
      }
    }

    const rule = await this.rules.save(this.rules.create({
      name: dto.name,
      mode: dto.mode,
      dimensions: dto.mode === 'system' ? dto.dimensions : null,
      text: dto.mode === 'text' ? dto.text : null,
      status,
      createdBy: userId,
    }))

    // 记录操作日志：发布记「新增规则」，草稿仅首次创建记「保存草稿」
    await this.recordOperation({
      type: status === 'draft' ? '保存草稿' : '新增规则',
      createdBy: userId,
      result: 'success',
      scope: 'rule',
      name: dto.name,
      targetId: String(rule.id),
      targets: [{ id: rule.id, name: dto.name }],
    })

    return { id: `custom-${rule.id}`, name: rule.name, status }
  }

  // ---------------------------------------------------------------------------
  // 更新自定义规则
  // ---------------------------------------------------------------------------

  async updateRule(ruleId: string, dto: CreateRuleDto, userId: number) {
    if (!ruleId.startsWith('custom-'))
      throw new BadRequestException('内置规则不可编辑')

    const id = Number.parseInt(ruleId.replace('custom-', ''))
    if (Number.isNaN(id))
      throw new BadRequestException('规则 ID 格式错误')

    const rule = await this.rules.findOne({ where: { id } })
    if (!rule)
      throw new NotFoundException('规则不存在')

    // 双重保护：内置规则（is_builtin=true）不可编辑
    if (rule.isBuiltin)
      throw new BadRequestException('内置规则不可编辑')

    // 校验名称唯一（排除自身）
    if (dto.name !== rule.name) {
      const nameExists = await this.rules.findOne({ where: { name: dto.name } })
      if (nameExists)
        throw new BadRequestException('规则名称已存在')
      if (BUILTIN_RULES.some(r => r.name === dto.name))
        throw new BadRequestException('规则名称与内置规则重复')
    }

    const status = dto.status ?? 'published'

    // 发布态走强校验；草稿态允许未完成内容（仅存当前内容）
    if (status === 'published') {
      if (dto.mode === 'system') {
        this.assertSystemRule(dto.dimensions)
      }
      else if (dto.mode === 'text') {
        if (!dto.text?.trim())
          throw new BadRequestException('自定义文本模式需提供规则文本')
      }
    }

    rule.name = dto.name
    rule.mode = dto.mode
    rule.dimensions = dto.mode === 'system' ? dto.dimensions : null
    rule.text = dto.mode === 'text' ? dto.text : null

    // 已发布规则不允许退回草稿：已发布规则可能已被任务引用（快照固化），
    // 一旦回退草稿，新任务无法再选，且已绑定该规则的任务下拉回显将失效。
    if (rule.status === 'published' && status === 'draft')
      throw new BadRequestException('已发布规则不可保存为草稿，仅可编辑发布态内容')

    rule.status = status
    await this.rules.save(rule)

    // 记录操作日志：发布记「编辑规则」，草稿（含已发布编辑降为草稿）记「保存草稿」
    await this.recordOperation({
      type: status === 'draft' ? '保存草稿' : '发布规则',
      createdBy: userId,
      result: 'success',
      scope: 'rule',
      name: dto.name,
      targetId: ruleId,
      targets: [{ id: ruleId, name: dto.name }],
    })

    return { id: ruleId, name: rule.name, status }
  }

  // ---------------------------------------------------------------------------
  // 删除自定义规则
  // ---------------------------------------------------------------------------

  async deleteRule(ruleId: string, userId: number) {
    if (!ruleId.startsWith('custom-'))
      throw new BadRequestException('内置规则不可删除')

    const id = Number.parseInt(ruleId.replace('custom-', ''))
    if (Number.isNaN(id))
      throw new BadRequestException('规则 ID 格式错误')

    const rule = await this.rules.findOne({ where: { id } })
    if (!rule)
      throw new NotFoundException('规则不存在')

    // 双重保护：内置规则（is_builtin=true）不可删除
    if (rule.isBuiltin)
      throw new BadRequestException('内置规则不可删除')

    await this.rules.delete(id)

    // 记录操作日志
    await this.recordOperation({
      type: '删除规则',
      createdBy: userId,
      result: 'success',
      scope: 'rule',
      name: rule.name,
      targetId: ruleId,
      targets: [{ id: ruleId, name: rule.name }],
    })

    return { id: ruleId }
  }

  // ---------------------------------------------------------------------------
  // 操作日志查询
  // ---------------------------------------------------------------------------

  async listOperationLogs(userId: number, isAdmin: boolean, dto: ListOperationLogsDto) {
    const qb = this.opLogs
      .createQueryBuilder('l')
      .orderBy('l.createdAt', 'DESC')
      .skip((dto.page - 1) * dto.pageSize)
      .take(dto.pageSize)

    if (!isAdmin)
      qb.andWhere('l.createdBy = :userId', { userId })

    if (dto.query)
      qb.andWhere('(l.name ILIKE :q OR l.type ILIKE :q OR l.actorName ILIKE :q)', { q: `%${dto.query}%` })
    if (dto.actor)
      qb.andWhere('l.actorName = :actor', { actor: dto.actor })
    if (dto.type)
      qb.andWhere('l.type = :type', { type: dto.type })
    if (dto.result)
      qb.andWhere('l.result = :result', { result: dto.result })
    if (dto.start) {
      const start = parseDayStart(dto.start)
      if (start)
        qb.andWhere('l.created_at >= :start', { start })
    }
    if (dto.end) {
      const end = parseDayEnd(dto.end)
      if (end)
        qb.andWhere('l.created_at <= :end', { end })
    }

    const [items, total] = await qb.getManyAndCount()
    return { items, total, page: dto.page, pageSize: dto.pageSize }
  }

  // ---------------------------------------------------------------------------
  // 操作日志记录（内部方法）
  // ---------------------------------------------------------------------------

  private async recordOperation(params: {
    type: string
    createdBy: number
    result: string
    scope: string
    name: string
    targetId: string | null
    targets: Array<{ id: number | string, name: string }>
    detail?: string | null
  }) {
    await this.opLogs.save(this.opLogs.create({
      type: params.type,
      createdBy: params.createdBy,
      actorName: await this.resolveActorName(params.createdBy),
      result: params.result,
      scope: params.scope,
      name: params.name,
      targetId: params.targetId,
      targets: params.targets,
      detail: params.detail || null,
    }))
  }

  /** 查用户昵称作为操作人；查不到时回退为空串，不阻断业务写入 */
  private async resolveActorName(userId: number): Promise<string> {
    try {
      const user = await this.users.findUserById(userId)
      return user?.nickname || user?.username || ''
    }
    catch {
      return ''
    }
  }

  // ---------------------------------------------------------------------------
  // 视频时长探测（前端浏览器读不到时的独立兜底，不依赖 PI 产物体系）
  // ---------------------------------------------------------------------------

  /**
   * 流式探测视频时长：只从 MinIO 拉视频容器的头部元数据段解析，不下载整个文件。
   *
   * - MP4/MOV：解析 moov → mvhd box（timescale + duration）；
   *   moov 通常在文件头（faststart）；若在文件尾则再按 box 偏移拉尾部一段重试；
   * - WebM/MKV：解析 EBML 顶层 Segment 的 Duration（含 SimpleBlock 时间码推算的兜底不做，
   *   WebM 时长缺失依赖 cue，课堂录像导出基本都带 Duration）。
   *
   * 解析失败返回 null（前端保持「待解析」，可手动补录），不抛错。
   */
  async probeDuration(objectKey: string): Promise<{ duration: string, seconds: number } | null> {
    const stat = await this.minio.tryStat(objectKey)
    if (!stat || !stat.size)
      return null

    const ext = extname(objectKey).toLowerCase()
    const seconds = ext === '.webm'
      ? await this.probeWebmDuration(objectKey, stat.size)
      : await this.probeMp4Duration(objectKey, stat.size)

    if (!seconds || !Number.isFinite(seconds) || seconds <= 0)
      return null
    return { duration: this.secondsToClock(seconds), seconds }
  }

  /** MP4/MOV：找 moov box → mvhd box 读 timescale/duration（v0 与 v1 版本兼容） */
  private async probeMp4Duration(objectKey: string, fileSize: number): Promise<number | null> {
    // 序扫顶层 box 头（每个 8 字节），小 box 原地读；遇到 mdat 用其 size 直接跳到下一个 box。
    // moov 在头（faststart）或尾（常规编码）都能覆盖，最多 3 次范围读取。
    let offset = 0
    let steps = 0
    while (offset + 8 <= fileSize && steps++ < 12) {
      const header = await this.minio.getRange(objectKey, offset, offset + 15)
      if (header.length < 8)
        return null
      let boxSize = header.readUInt32BE(0)
      const type = header.toString('latin1', 4, 8)
      if (boxSize === 1) {
        // largesize：64 位 box
        if (header.length < 16)
          return null
        boxSize = Number(header.readBigUInt64BE(8))
      }
      else if (boxSize === 0) {
        // box 到文件尾
        boxSize = fileSize - offset
      }
      if (boxSize < 8 || offset + boxSize > fileSize)
        return null // 结构损坏

      if (type === 'moov') {
        // mp4 实践上限：moov 一般 < 8 MiB（课堂录像多音轨高清也远小于此）
        if (boxSize > 8 * 1024 * 1024)
          return null
        const moov = await this.minio.getRange(objectKey, offset, offset + boxSize - 1)
        return mvhdDuration(moov)
      }
      if (type === 'mdat' || type === 'free' || type === 'skip' || type === 'wide') {
        offset += boxSize // mdat 用 size 跳过，不读内容
        continue
      }
      // 其他小 box（ftyp 等）：直接顺序读过去
      offset += boxSize
    }
    return null
  }

  /** WebM：解析 EBML 头找 Segment → Info → Duration（float，timescale 默认 1e9 纳秒） */
  private async probeWebmDuration(objectKey: string, fileSize: number): Promise<number | null> {
    // EBML 头 + Segment Size 通常远小于 64 KiB，拉头部足够
    const head = await this.minio.getRange(objectKey, 0, Math.min(64 * 1024 - 1, fileSize - 1))
    return parseWebmDuration(head)
  }

  /** 秒 → HH:MM:SS（小时按需扩展到三位，与 DTO 校验一致） */
  private secondsToClock(seconds: number): string {
    const total = Math.round(seconds)
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  // ---------------------------------------------------------------------------
  // 工作台摘要统计
  // ---------------------------------------------------------------------------

  /**
   * 工作台摘要统计。
   *
   * 口径（FR-TEACH-05，2026-11-09 评审确认）：
   * - 范围：管理员看全平台，普通用户仅看自己创建的任务（与任务列表权限一致）；
   * - 累计处理时长：status=done 任务媒体时长之和（HH:MM:SS 解析为秒累加）；
   *   duration 为「待解析」（历史任务/自动读取失败且未补录）的静默跳过，不阻断统计；
   * - 同份媒体重复上传视为独立任务，全部计入，不做去重。
   */
  async summary(userId: number, isAdmin = false) {
    const allTasks = await this.tasks.find({
      where: isAdmin ? {} : { createdBy: userId },
      order: { createdAt: 'DESC' },
    })

    const doneTasks = allTasks.filter(t => t.status === 'done')
    const totalDuration = doneTasks.reduce((sum, t) => {
      const seconds = this.durationToSeconds(t.duration)
      return sum + seconds
    }, 0)

    return {
      totalTasks: allTasks.length,
      doneTasks: doneTasks.length,
      totalDuration: Math.round(totalDuration / 60), // 分钟
    }
  }

  // ---------------------------------------------------------------------------
  // 导出报告（返回下载 URL 或文件流）
  // ---------------------------------------------------------------------------

  async exportTask(id: number, dto: ExportTaskDto, userId: number, isAdmin: boolean) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task)
      throw new NotFoundException('任务不存在')
    if (!this.canOperate(task, 'export', userId, isAdmin))
      throw new ForbiddenException('无权导出该任务')

    if (!task.report)
      throw new BadRequestException('该成果尚未生成，无法导出')

    // 记录操作日志
    await this.recordOperation({
      type: '导出报告',
      createdBy: userId,
      result: 'success',
      scope: 'course',
      name: task.course,
      targetId: String(task.id),
      targets: [{ id: task.id, name: task.course }],
    })

    // 导出逻辑在前端实现（HTML/DOCX/PDF）
    // 后端仅返回报告数据，前端构造文件
    return {
      taskId: id,
      content: task.report,
      taskInfo: {
        title: task.title,
        course: task.course,
        teacher: task.teacher,
        subject: task.subject,
        teachingDate: task.teachingDate,
        mediaType: task.mediaType,
        templateId: task.templateId,
      },
    }
  }

  // ---------------------------------------------------------------------------
  // 权限校验（体系内置 RBAC，此处仅做资源归属判断）
  // ---------------------------------------------------------------------------

  /** 管理员全权；普通用户仅能访问自己上传的任务 */
  private canAccess(task: TeachingTaskEntity, userId: number, admin: boolean): boolean {
    return admin || task.createdBy === userId
  }

  /**
   * 操作权限由控制器校验；此处只校验课程数据范围和任务状态。
   * 唯一护栏：任务进行中（排队/处理中）禁止编辑/删除/重试类变更操作，
   * 避免与后台运行结果竞态。待测评（awaiting_review）尚未启动，允许编辑/删除。
   * 启动测评要求处于待测评状态。
   */
  private canOperate(
    task: TeachingTaskEntity,
    action: string,
    userId: number,
    admin: boolean,
  ): boolean {
    if (!this.canAccess(task, userId, admin))
      return false
    if (action === 'evaluate')
      return !!task.awaitingReview && !this.isActive(task)
    if (action === 'retry' && task.status === 'interrupted')
      return true
    return ['edit', 'delete', 'retry', 'export'].includes(action)
      ? !this.isActive(task)
      : true
  }

  private isActive(task: TeachingTaskEntity): boolean {
    // 仅后台真正在跑（排队/处理中）才算进行中；待测评（awaiting_review）尚未启动，允许编辑/删除/重试
    return ['queued', 'running', 'interrupted', 'recovering'].includes(task.status)
  }

  // ---------------------------------------------------------------------------
  // 终态快照回填（参考 pharmacy-agent 模式）
  // ---------------------------------------------------------------------------

  private async applyRunSnapshot(task: TeachingTaskEntity, run: PiRunEntity | null): Promise<boolean> {
    if (!this.isActive(task))
      return false
    // 无恢复数据的中断不能继续，业务状态直接归为失败，允许重新测评。
    // 配置待修复、操作待核对等暂时阻塞仍保留中断，不丢弃可恢复的原任务。
    if ((run?.status === PiRunStatus.INTERRUPTED
      && (!run.runtimeStateRef || run.recoveryStorage?.purged === true || run.interruptionCode === 'RECOVERY_PURGED' || !!run.cancelRequestedAt))
    || (!run && task.status === 'interrupted')) {
      task.status = 'failed'
      task.error = '本次测评未能完成，请重新测评'
      if (task.transcriptionStatus !== 'done')
        task.transcriptionStatus = 'failed'
      return true
    }
    if (!run)
      return false
    if ([PiRunStatus.INTERRUPTED, PiRunStatus.RECOVERING, PiRunStatus.RUNNING].includes(run.status)
      && task.status !== run.status) {
      task.status = run.status
      task.error = run.status === PiRunStatus.INTERRUPTED ? '执行已中断，等待有权限的用户核对后继续' : null
      return true
    }

    if (run.status === PiRunStatus.SUCCEEDED) {
      task.status = 'done'
      task.result = run.result
      task.error = null
      await this.applyArtifacts(task, run.result)

      // 无结构化报告视为评测未完成：即使 run 成功，模型未产出报告（report.data 为空，
      // 常见于解析/服务不可达时模型未调用 report_result）也判失败，避免被误判为
      // 「已完成」（前端此前会因 run done 而展示完成态）。报告是评测任务的硬性交付物。
      if (!task.report) {
        task.status = 'failed'
        task.error = '本次运行未产出结构化报告，判定失败'
        if (task.transcriptionStatus !== 'failed')
          task.transcriptionStatus = 'failed'
      }
      return true
    }
    if (run.status === PiRunStatus.FAILED || run.status === PiRunStatus.CANCELLED) {
      // teaching_tasks 状态枚举无 cancelled，取消与失败统一落到 failed，
      // 否则写回 queued 会让下次懒回填再次命中，任务永久停在排队中。
      const cancelled = run.status === PiRunStatus.CANCELLED
      task.status = 'failed'
      task.error = run.error || (cancelled ? '任务已取消' : null)
      if (task.transcriptionStatus !== 'done')
        task.transcriptionStatus = 'failed'
      return true
    }
    if (run.status === PiRunStatus.RUNNING && task.status === 'queued') {
      task.status = 'running'
      if (task.transcriptionStatus === 'queued')
        task.transcriptionStatus = 'running'
      return true
    }
    return false
  }

  /**
   * 从运行结果提取产物引用并回写任务（懒回填统一入口）。
   *
   * v5 契约（skill 直调服务，2026-11-05 v3 提示词重构）：
   * - 转录/抽帧产物落在平台 pi_artifacts（run 级产物导出），不再上传
   *   MinIO 业务目录，transcriptionStatus 不再以 MinIO 存在性判定——
   *   run 成功且产出统一报告（report 非空）即视为转写流程完成；key 检查仅作历史兼容
   *   （旧任务重跑前已有归档时仍能回填 transcriptTxtKey）。
   * - report ← data 对象整体（含 unifiedReport 及其他业务字段）；data 缺失时置 null，
   *   由 applyRunSnapshot 据「无报告即失败」判任务 failed，前端明示未产出结构化报告。
   */
  private async applyArtifacts(task: TeachingTaskEntity, result: Record<string, unknown> | null) {
    if (!result || typeof result !== 'object')
      return

    // 转写产物：仅作历史兼容——旧链路（MCP 工具归档 MinIO）的产物存在时回填；
    // v3 起新链路产物在 pi_artifacts，存在性缺失不再判定为转写失败。
    const txtKey = transcriptTxtKeyForBusiness(BUSINESS_SCOPE, String(task.id))
    const txtExists = await this.minio.exists(txtKey).catch(() => false)
    if (txtExists) {
      task.transcriptTxtKey = txtKey
      task.transcriptionStatus = 'done'
    }
    else if (task.status === 'done') {
      // 仅当本任务已产出结构化报告（applyRunSnapshot 已校验 report 非空）才视为转写完成；
      // 无报告时 applyRunSnapshot 会把任务回写为 failed，不会走到这里。
      task.transcriptionStatus = 'done'
    }

    // 模型偶发把 data 序列化成 JSON 字符串而非对象（v2 提示词已要求传对象，但模型未必服从）。
    // 后端容错：字符串则先 JSON.parse 再回填，避免前端因缺 report 显示「未产出结构化报告」。
    const data = (result as { data?: unknown }).data
    task.report = this.normalizeReportData(data)
  }

  /**
   * 归一化 report_result.data：兼容与修复模型输出的四种偏差，非法才置 null。
   *
   * 真实案例（run b6532576，task 4）：模型调用 report_result 时
   *   a) data 没写对象、写成 JSON 字符串（提示词已禁，模型偶发仍犯）；
   *   b) 字符串尾部多一个 '}'（顶层闭合后又补了个括号），JSON.parse 整串直接抛
   *      「Unexpected non-whitespace character after JSON」，7562 字符报告全废，
   *      任务被判「未产出结构化报告」失败；
   *   c) 报告主体平铺在顶层，unifiedReport 键下只剩 rule —— 与前端契约
   *      （report.unifiedReport = 报告本体）错位，即使解析成功也渲染不出。
   * 修复顺序：解析（严格）→ 尾部残余修复（截到首个顶层闭合处）→ 形状归一
   * （平铺键收纳进 unifiedReport）。
   */
  private normalizeReportData(data: unknown): Record<string, unknown> | null {
    if (!data)
      return null
    let parsed: unknown = data
    if (typeof data === 'string') {
      const trimmed = data.trim()
      parsed = this.parseJsonLenient(trimmed)
      if (parsed === null)
        return null
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return null
    return this.coerceUnifiedReport(parsed as Record<string, unknown>)
  }

  /**
   * 宽松 JSON 解析：先严格 parse；失败时定位首个顶层闭合 '}' 截断后再试。
   * 典型场景：模型长输出在顶层闭合后追加了多余字符（多写括号、尾随换行/文字），
   * 严格 parse会因 "Unexpected non-whitespace character after JSON" 整串作废。
   * 截断按大括号深度扫描并跳过字符串（含转义），保证嵌套结构不受影响。
   */
  private parseJsonLenient(trimmed: string): unknown {
    try {
      return JSON.parse(trimmed)
    }
    catch { /* fallthrough */ }
    let depth = 0
    let inStr = false
    let esc = false
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i]
      if (inStr) {
        if (esc)
          esc = false
        else if (ch === '\\')
          esc = true
        else if (ch === '"')
          inStr = false
        continue
      }
      if (ch === '"') {
        inStr = true
      }
      else if (ch === '{') {
        depth++
      }
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          // 第一个顶层闭合处截断，丢掉其后残余字符再解析
          try {
            return JSON.parse(trimmed.slice(0, i + 1))
          }
          catch {
            return null
          }
        }
      }
    }
    return null
  }

  /**
   * 形状归一：前端契约是 report.unifiedReport = 报告本体（rule/dimensions/score/…）。
   * 模型偶发把报告键平铺在 data 顶层、unifiedReport 只剩 rule。按两种形态收纳：
   *   1) 顶层已有完整 unifiedReport（含 dimensions）→ 原样返回；
   *   2) 顶层有报告键（dimensions/score/minutes/frames 任意之一）但没有完整
   *      unifiedReport → 把统一报告键收纳进 unifiedReport，其余顶层键（如
   *      调试信息）保留在顶层不动。
   * 其余无法识别的形态原样返回（宁可多兼容，不再扩大丢弃面）。
   */
  private coerceUnifiedReport(parsed: Record<string, unknown>): Record<string, unknown> | null {
    const REPORT_KEYS = ['dimensions', 'score', 'grade', 'minutes', 'frames'] as const

    const existing = parsed.unifiedReport
    if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
      const ur = existing as Record<string, unknown>
      if (REPORT_KEYS.some(key => ur[key] !== undefined))
        return parsed // 形态正确：unifiedReport 是报告本体
    }

    const flattened = REPORT_KEYS.filter(key => parsed[key] !== undefined)
    if (flattened.length > 0) {
      const ur: Record<string, unknown> = {}
      // 报告本体键：位置在顶层的收进 unifiedReport（含 minutesVersion）
      for (const key of ['rule', 'reportTitle', 'minutesVersion', ...REPORT_KEYS]) {
        if (parsed[key] !== undefined) {
          ur[key] = parsed[key]
          delete parsed[key]
        }
      }
      // 兼容 model 把 rule 塞进 unifiedReport（只剩 rule 的半成品形态）
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        for (const [k, v] of Object.entries(existing as Record<string, unknown>)) {
          if (ur[k] === undefined)
            ur[k] = v
        }
      }
      parsed.unifiedReport = ur
      return parsed
    }
    return parsed // 无法识别的报告形态：原样透传，由前端判 missing
  }

  // ---------------------------------------------------------------------------
  // 工作流提交与提示词
  // ---------------------------------------------------------------------------

  /**
   * 重新提交 PI 工作流（启动测评 / 失败重试共用）。
   *
   * 幂等：每次都用新的 idempotency_key，否则会命中上一次运行并返回旧结果。
   * 资源：沿用上传时登记的 pi_resources 快照，不重复登记。
   * 产物：单结果模式下重跑即覆盖，旧 report 清空避免详情页残留过期报告。
   *
   * 归属：执行人始终是当前操作者（run 归属、模型授权、产物落点都跟随执行人）；
   * 课程视频资源登记在上传者名下，故显式传入 resourceOwnerId = task.createdBy，
   * 由 pi-resource 按归属者租户定位并在对象级按执行人校验读权限。
   * 代他人提交（执行人 ≠ 上传者）需课程管理权限，由 PiWorkflowService 校验课程与资源范围。
   */
  private async resubmit(task: TeachingTaskEntity, userId: number) {
    if (!task.resourceId)
      throw new BadRequestException('该任务缺少视频资源，无法重新提交')

    const run = await this.workflows.submit({
      workflow: WORKFLOW_NAME,
      task: this.buildTaskPrompt({
        objectKey: task.objectKey || '',
        fileName: task.fileName,
        course: task.course,
        teacher: task.teacher,
        subject: task.subject,
        templateId: task.templateId,
        ruleSnapshot: task.ruleSnapshot,
        businessId: String(task.id),
      }),
      idempotency_key: `teach-${task.id}-${Date.now()}-${randomUUID().slice(0, 8)}`,
      resource_ids: [task.resourceId],
      allow_output_export: true,
    }, userId, {
      // 资源归属上传者（执行人仍是当前操作者）：资源登记在上传者名下，
      // 由 pi-resource 按归属者租户定位资源、按执行人做对象级读权限校验。
      resourceOwnerId: task.createdBy,
      teachingTaskId: task.id,
    })

    task.runId = run.id
    task.status = 'queued'
    task.error = null
    task.report = null
    if (task.transcriptionStatus !== 'done')
      task.transcriptionStatus = 'queued'
    await this.tasks.save(task)
    return run
  }

  /** 构造 PI 工作流任务提示词（上传与重提共用，保证两次提示词一致） */
  private buildTaskPrompt(params: {
    objectKey: string
    fileName: string
    course: string
    teacher: string
    subject: string
    templateId: string
    ruleSnapshot?: Record<string, unknown> | null
    /** 测评任务 ID：业务归属标识（business_id） */
    businessId: string
  }): string {
    return [
      `对课堂视频进行教学分析。`,
      params.objectKey ? `视频对象键：${params.objectKey}` : '',
      `原始文件名：${params.fileName || 'media'}`,
      `课程名称：${params.course}`,
      `授课教师：${params.teacher}`,
      `学科：${params.subject}`,
      `评测规则：${params.templateId || 'record'}`,
      this.renderRuleText(params.ruleSnapshot, params.templateId),
      `业务归属：business_scope=${BUSINESS_SCOPE}，business_id=${params.businessId}`,
      '请先对课堂视频进行转写，再根据转写内容生成课堂分析报告和教学测评。',
    ].filter(Boolean).join('\n')
  }

  /**
   * 把规则快照渲染成人类可读的提示词段落：
   * - 文本模式：直接展开规则全文（分析口径完全由用户文本决定）
   * - 系统模式（内置 / 自定义）：统一按「维度 + 指标 + 分值」的 dimensions 结构逐项展开
   * 快照缺失 dimensions 时，内置规则回退到内置八指标分组，保证提示词里始终有可执行的评分口径。
   */
  private renderRuleText(snapshot: Record<string, unknown> | null | undefined, templateId: string): string {
    const builtin = BUILTIN_RULES.find(r => r.id === (templateId || 'record')) || BUILTIN_RULES[0]

    const lines: string[] = []
    const name = typeof snapshot?.name === 'string' && snapshot.name ? snapshot.name : builtin.name
    lines.push(`评测规则详情（${name}）：`)

    // 1. 自定义文本模式：规则全文即评分口径
    const text = snapshot?.text ?? snapshot?.content
    if (snapshot?.mode === 'text' && typeof text === 'string' && text.trim()) {
      lines.push(text.trim())
      return lines.join('\n')
    }

    // 2. 系统模式：统一按「维度 + 指标 × 分值」展开。
    //    有快照 dimensions 用快照；缺失时内置规则用内置八指标分组兜底，
    //    保证自定义与内置的渲染口径一致，内置指标也能带分组与分值进入提示词。
    let dims = snapshot?.dimensions
    if (!Array.isArray(dims) || dims.length === 0) {
      const snapWeights = Array.isArray(snapshot?.weights)
        && (snapshot.weights as unknown[]).length >= BUILTIN_INDICATORS.length
        && (snapshot.weights as unknown[]).every(w => typeof w === 'number')
        ? snapshot.weights as number[]
        : builtin.weights
      const grouped = new Map<string, { name: string, score: number }[]>()
      BUILTIN_INDICATORS.forEach((ind, i) => {
        if (!grouped.has(ind.group))
          grouped.set(ind.group, [])
        grouped.get(ind.group)!.push({ name: ind.name, score: snapWeights[i] })
      })
      dims = [...grouped.entries()].map(([group, indicators]) => ({ name: group, indicators }))
    }

    for (const dim of dims as Array<{ name?: unknown, indicators?: unknown }>) {
      if (!dim || typeof dim !== 'object')
        continue
      const { name: dimName, indicators } = dim
      if (typeof dimName !== 'string' || !Array.isArray(indicators))
        continue
      lines.push(`【${dimName}】`)
      for (const item of indicators) {
        if (!item || typeof item !== 'object')
          continue
        const ind = item as { name?: unknown, score?: unknown }
        if (typeof ind.name === 'string')
          lines.push(`- ${ind.name}（分值 ${typeof ind.score === 'number' ? ind.score : '?'}）`)
      }
    }
    return lines.join('\n')
  }

  private durationToSeconds(value: string): number {
    if (!value || !/^\d+(?::\d{2}){1,2}$/.test(value))
      return 0
    return value.split(':').reduce((a, n) => a * 60 + Number(n), 0)
  }
}

// ---------------------------------------------------------------------------
// 视频容器时长解析（纯函数，无状态）
// ---------------------------------------------------------------------------

/** 在完整 moov box buffer 内找 mvhd 并解析 timescale/duration（v0：32 位时长；v1：64 位） */
function mvhdDuration(moov: Buffer): number | null {
  let inner = 8
  while (inner + 8 <= moov.length) {
    const innerSize = moov.readUInt32BE(inner)
    const innerType = moov.toString('latin1', inner + 4, inner + 8)
    if (innerSize < 8 || inner + innerSize > moov.length)
      return null
    if (innerType === 'mvhd') {
      const version = moov.readUInt8(inner + 8)
      let timescale: number
      let duration: number
      if (version === 1) {
        // v1: version/flags(4) + create(8) + modify(8) + timescale(4) + duration(8)
        timescale = moov.readUInt32BE(inner + 28)
        duration = Number(moov.readBigUInt64BE(inner + 32))
      }
      else {
        // v0: version/flags(4) + create(4) + modify(4) + timescale(4) + duration(4)
        timescale = moov.readUInt32BE(inner + 20)
        duration = moov.readUInt32BE(inner + 24)
      }
      if (!timescale || !duration)
        return null
      return duration / timescale
    }
    inner += innerSize
  }
  return null
}

/** EBML ID VINT：值保留 marker 位（Matroska 元素 ID 语义 = 原始字节整数），如 Segment=0x18538067 */
function readEbmlId(buf: Buffer, offset: number): { value: number, length: number } | null {
  if (offset >= buf.length)
    return null
  const first = buf[offset]
  if (first === 0)
    return null
  let length = 1
  let mask = 0x80
  while (!(first & mask)) {
    mask >>= 1
    length++
    if (length > 8)
      return null
  }
  if (offset + length > buf.length)
    return null
  let value = first
  for (let i = 1; i < length; i++)
    value = value * 256 + buf[offset + i]
  return { value, length }
}

/** EBML size VINT：值去掉 marker 位；全 1 数据位为未知大小（value 置 null） */
function readEbmlSize(buf: Buffer, offset: number): { value: number | null, length: number } | null {
  if (offset >= buf.length)
    return null
  const first = buf[offset]
  if (first === 0)
    return null
  let length = 1
  let mask = 0x80
  while (!(first & mask)) {
    mask >>= 1
    length++
    if (length > 8)
      return null
  }
  if (offset + length > buf.length)
    return null
  let value = first & (mask - 1)
  for (let i = 1; i < length; i++)
    value = value * 256 + buf[offset + i]
  return { value: value === 2 ** (7 * length) - 1 ? null : value, length }
}

/**
 * WebM/MKV 头部解析：顶层走位找 Segment(0x18538067) → Info(0x1549A966) →
 * Duration(0x4489, float) × TimestampScale(0x2AD7B1, ns, 默认 1e6)。
 */
function parseWebmDuration(buf: Buffer): number | null {
  let offset = 0
  while (offset < buf.length) {
    const id = readEbmlId(buf, offset)
    if (!id)
      return null
    const size = readEbmlSize(buf, offset + id.length)
    if (!size)
      return null
    const bodyStart = offset + id.length + size.length

    if (id.value === 0x18538067) { // Segment
      // size 可能为未知（流式封装），end 取到 buffer 尾
      const segEnd = size.value === null ? buf.length : Math.min(bodyStart + size.value, buf.length)

      // Segment body 里的第一个子元素应是 Info；逐元素走位找到它
      let cur = bodyStart
      while (cur < segEnd && cur < buf.length) {
        const childId = readEbmlId(buf, cur)
        if (!childId)
          return null
        const childSize = readEbmlSize(buf, cur + childId.length)
        if (!childSize)
          return null
        const childBody = cur + childId.length + childSize.length

        if (childId.value === 0x1549A966) { // Info
          const infoEnd = childSize.value === null
            ? segEnd
            : Math.min(childBody + childSize.value, segEnd, buf.length)
          return parseWebmInfo(buf, childBody, infoEnd)
        }
        if (childSize.value === null)
          return null // 非目标子元素尺寸未知：无法继续走位
        cur = childBody + childSize.value
      }
      return null
    }
    if (size.value === null)
      return null // 顶层非 Segment 元素尺寸未知：无法继续走位
    offset = bodyStart + size.value
  }
  return null
}

/** Segment 内找 Info 元素，读 Duration 与 TimestampScale */
function parseWebmInfo(buf: Buffer, start: number, end: number): number | null {
  let offset = start
  let timescale = 1e6 // Matroska 规范默认 1ms（纳秒）
  let durationTicks: number | null = null

  while (offset < end && offset < buf.length) {
    const id = readEbmlId(buf, offset)
    if (!id)
      break
    const size = readEbmlSize(buf, offset + id.length)
    if (!size)
      break
    const bodyStart = offset + id.length + size.length
    if (size.value === null)
      break // 子元素尺寸未知：Info 内不应出现，拿现有信息结算
    const elEnd = Math.min(bodyStart + size.value, end, buf.length)
    const dataLen = Math.max(0, elEnd - bodyStart)

    if (id.value === 0x2AD7B1) { // TimestampScale
      let val = 0
      for (let i = 0; i < Math.min(dataLen, 8); i++)
        val = val * 256 + buf[bodyStart + i]
      if (val > 0)
        timescale = val
    }
    else if (id.value === 0x4489) { // Duration
      durationTicks = readWebmFloat(buf, bodyStart, dataLen)
    }
    else if (id.value === 0x1654AE6B || id.value === 0x1F43B675) {
      break // Tracks/Cluster：Info 一定在 Segment 最前，遇到即结束
    }
    offset = elEnd
  }

  if (durationTicks === null)
    return null
  return (durationTicks * timescale) / 1e9
}

/** EBML float：按字节数选 4/8 字节浮点 */
function readWebmFloat(buf: Buffer, offset: number, length: number): number | null {
  try {
    if (length === 4)
      return buf.readFloatBE(offset)
    if (length === 8)
      return buf.readDoubleBE(offset)
  }
  catch {
    return null
  }
  return null
}
