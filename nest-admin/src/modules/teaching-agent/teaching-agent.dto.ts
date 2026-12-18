import { Transform, Type } from 'class-transformer'
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'

/** 视频时长探测请求：objectKey 须为本人 teaching 目录下的对象 */
export class ProbeDurationDto {
  @IsString()
  @Matches(/^netdisk\/teaching\/\d+\/[0-9a-f-]{36}\.(mp4|webm|mov)$/, { message: 'object_key 格式错误' })
  object_key: string
}

/** 第一步上传音视频返回的对象键，第二步创建任务时回传 */
export class UploadedMediaInfo {
  objectKey: string
  fileName: string
  mediaType: 'video' | 'audio'
  fileSize: string
}

/**
 * 第二步创建测评任务（JSON body）。
 *
 * 文件已由 POST /teaching-agent/media 先行落盘，这里只需传 object_key + 元数据，
 * 后端据此登记 pi_resources 并提交工作流。
 */
export class CreateTeachingTaskDto {
  @IsString()
  @Matches(/^netdisk\/teaching\/\d+\/[0-9a-f-]{36}\.(mp4|webm|mov)$/, { message: 'object_key 格式错误，请先调用 POST /teaching-agent/media 上传视频文件' })
  object_key: string

  /** 原始文件名（可选，用于台账展示；缺省取 object_key 尾段） */
  @IsOptional()
  @IsString()
  @MaxLength(400)
  file_name?: string

  @IsString()
  @Matches(/^[\w.:-]{8,120}$/, { message: 'idempotency_key 格式：8-120 位字母数字与 . _ : -' })
  idempotency_key: string

  @IsString()
  @MaxLength(100)
  course: string

  @IsString()
  @MaxLength(50)
  teacher: string

  @IsString()
  @MaxLength(40)
  subject: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  stage?: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  grade?: string

  @IsOptional()
  @IsString()
  @MaxLength(100)
  classroom?: string

  @IsOptional()
  @IsDateString()
  teaching_date?: string

  /** 前端读取的视频时长（HH:MM:SS，浏览器解码读取；读不到时省略，后续可探测或手动补录） */
  @IsOptional()
  @Matches(/^\d{1,3}:\d{2}:\d{2}$/, { message: 'duration 格式：HH:MM:SS' })
  duration?: string

  /** 评测规则 ID */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  template_id?: string

  /** 规则快照（上传时所选规则的完整副本，JSON body 内直接传对象） */
  @IsOptional()
  @IsObject()
  rule_snapshot?: Record<string, unknown>

  /** 是否需要管理员审核 */
  @IsOptional()
  @IsBoolean()
  requires_review?: boolean
}

/** 任务列表分页+筛选 */
export class ListTeachingTasksDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 10

  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string

  @IsOptional()
  @IsString()
  @MaxLength(50)
  teacher?: string

  @IsOptional()
  @IsIn(['awaiting_review', 'queued', 'running', 'interrupted', 'recovering', 'done', 'failed'])
  status?: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  stage?: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  grade?: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  subject?: string

  @IsOptional()
  @IsDateString()
  start?: string

  @IsOptional()
  @IsDateString()
  end?: string
}

/** 编辑任务信息 */
export class UpdateTeachingTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string

  @IsOptional()
  @IsString()
  @MaxLength(100)
  course?: string

  @IsOptional()
  @IsString()
  @MaxLength(50)
  teacher?: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  subject?: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  stage?: string

  @IsOptional()
  @IsString()
  @MaxLength(20)
  grade?: string

  @IsOptional()
  @IsString()
  @MaxLength(100)
  classroom?: string

  @IsOptional()
  @IsDateString()
  teaching_date?: string

  /** 手动补录视频时长（HH:MM:SS）；仅当任务 duration 仍为「待解析」时可写入 */
  @IsOptional()
  @Matches(/^\d{1,3}:\d{2}:\d{2}$/, { message: 'duration 格式：HH:MM:SS' })
  duration?: string

  /** 变更评测规则：仅当任务处于「待评测」或「失败」状态可传；后端从已发布规则库重新生成快照 */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  template_id?: string
}

/** 启动测评 */
export class StartTaskDto {}

/** 批量启动测评 */
export class BatchStartTasksDto {
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids: number[]
}

/** 导出报告 */
export class ExportTaskDto {
  @IsOptional()
  @IsIn(['html', 'docx', 'pdf'])
  format?: string
}

/** 系统模式规则：单条指标 */
class RuleIndicator {
  @IsOptional()
  @IsString()
  name: string

  @IsOptional()
  score: number
}

/** 系统模式规则：单个维度 */
class RuleDimension {
  @IsOptional()
  @IsString()
  name: string

  @IsOptional()
  @IsArray()
  @Type(() => RuleIndicator)
  indicators: RuleIndicator[]
}

/** 新增自定义规则 */
export class CreateRuleDto {
  @IsString()
  @MaxLength(100)
  name: string

  /** 系统格式：dimensions+indicators+scores / 自定义文本 */
  @IsIn(['system', 'text'])
  mode: string

  /**
   * 系统模式下的维度+指标+分值结构。
   * 必须用 @Type 声明元素类型：全局 ValidationPipe 开了 enableImplicitConversion，
   * 若只依赖 TS 元数据（design:type = Array），class-transformer 会把每个维度对象
   * 误转换为数组（对象 → []），导致入库数据变成 [[],[]] 空壳结构。
   */
  @IsOptional()
  @IsArray()
  @Type(() => RuleDimension)
  dimensions?: RuleDimension[]

  /** 自定义文本模式下的规则文本 */
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string

  /** 规则状态：draft（保存草稿，跳过强校验）/ published（发布，走强校验）。缺省视为 published */
  @IsOptional()
  @IsIn(['draft', 'published'])
  status?: 'draft' | 'published'
}

/** 操作日志查询 */
export class ListOperationLogsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20

  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string

  @IsOptional()
  @IsString()
  @MaxLength(50)
  actor?: string

  @IsOptional()
  @IsString()
  type?: string

  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsIn(['success', 'failed'])
  result?: string

  @IsOptional()
  @IsDateString()
  start?: string

  @IsOptional()
  @IsDateString()
  end?: string
}
