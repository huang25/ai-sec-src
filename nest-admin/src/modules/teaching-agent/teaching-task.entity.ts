import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * AI课程评测任务（analysis-only 模式）。
 *
 * 台账定位：run_id 关联 platform.pi_runs（执行明细在 PI 体系），本表
 * 存业务视角的音视频引用、任务元数据与结果快照（防运行数据按保留策略
 * 回收后丢失结果）。状态由查询时对 pi_runs 懒回填。
 *
 * 简化说明：所有任务均为 analysis 类型，结果单份存 report 列（不做版本管理），
 * status/error 同时表示任务级和 part 级状态。
 */
@Entity({ name: 'teaching_tasks' })
@Index('idx_teaching_task_owner', ['createdBy', 'createdAt'])
export class TeachingTaskEntity extends CommonEntity {
  /** 关联 pi_runs.id */
  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null

  /** 关联 pi_resources.id */
  @Column({ name: 'resource_id', type: 'uuid', nullable: true })
  resourceId: string | null

  /** MinIO 对象键 netdisk/teaching/{userId}/{uuid}.{ext} */
  @Column({ name: 'object_key', type: 'varchar', length: 1024, nullable: true })
  objectKey: string | null

  @Column({ type: 'varchar', length: 200 })
  title: string

  @Column({ type: 'varchar', length: 100 })
  course: string

  @Column({ type: 'varchar', length: 50 })
  teacher: string

  @Column({ type: 'varchar', length: 40 })
  subject: string

  /** 小学 / 初中 / 高中 / 其他 */
  @Column({ type: 'varchar', length: 20, default: '' })
  stage: string

  @Column({ type: 'varchar', length: 20, default: '' })
  grade: string

  @Column({ type: 'varchar', length: 100, default: '' })
  classroom: string

  @Column({ name: 'teaching_date', type: 'date', nullable: true })
  teachingDate: Date | null

  /** video / audio */
  @Column({ name: 'media_type', type: 'varchar', length: 10, default: 'audio' })
  mediaType: string

  @Column({ name: 'file_name', type: 'varchar', length: 400, default: '' })
  fileName: string

  @Column({ name: 'file_size', type: 'varchar', length: 20, default: '' })
  fileSize: string

  @Column({ type: 'varchar', length: 20, default: '待解析' })
  duration: string

  /** 评测规则 ID: record / observation / summary / 自定义规则 ID */
  @Column({ name: 'template_id', type: 'varchar', length: 40, default: 'record' })
  templateId: string

  /** 规则快照（上传时所选规则的完整副本） */
  @Column({ name: 'rule_snapshot', type: 'jsonb', nullable: true })
  ruleSnapshot: Record<string, unknown> | null

  /** queued / running / done / failed */
  @Column({ name: 'transcription_status', type: 'varchar', length: 20, default: 'queued' })
  transcriptionStatus: string

  /** 转写全文 txt 的 MinIO 对象键（转录工具层上传，懒回填时回写） */
  @Column({ name: 'transcript_txt_key', type: 'varchar', length: 1024, nullable: true })
  transcriptTxtKey: string | null

  /** 视频抽帧元数据数组（图片本体在 MinIO）：[{file, timestamp, timestampSec, selectionReason, objectKey}] */
  @Column({ type: 'jsonb', default: [] })
  frames: Record<string, unknown>[]

  /** queued / running / done / failed / awaiting_review（同时表示 part 状态） */
  @Column({ type: 'varchar', length: 20, default: 'queued' })
  status: string

  /** 最终结果快照（PI 运行 succeeded 后回填） */
  @Column({ type: 'jsonb', nullable: true })
  result: Record<string, unknown> | null

  @Column({ type: 'text', nullable: true })
  error: string | null

  /** 评测报告单结果（原 versions[0].content 迁移而来，含 unifiedReport） */
  @Column({ type: 'jsonb', nullable: true })
  report: Record<string, unknown> | null

  @Column({ name: 'awaiting_review', type: 'boolean', default: false })
  awaitingReview: boolean

  @Column({ name: 'created_by', type: 'integer' })
  createdBy: number
}
