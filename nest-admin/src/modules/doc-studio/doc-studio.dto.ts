import { Transform, Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import { DOC_STUDIO_MATERIAL_KEY_PATTERN, DOC_STUDIO_TEMPLATE_KEY_PATTERN } from './doc-storage'

/** 文档状态取值：列表查询支持逗号分隔的聚合口径（如「待处理」= needs_input,failed,validation_failed,interrupted） */
const DOC_DOCUMENT_STATUS_PATTERN
  = /^(queued|running|interrupted|recovering|done|failed|needs_input|validation_failed|cancelled)(,(queued|running|interrupted|recovering|done|failed|needs_input|validation_failed|cancelled))*$/

/** 模板列表查询 */
export class ListDocTemplatesDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20

  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string

  /** all / enabled / disabled */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string
}

/** 第二步：登记模板（文件已由上传接口落盘） */
export class CreateDocTemplateDto {
  @IsString()
  @Matches(DOC_STUDIO_TEMPLATE_KEY_PATTERN, { message: 'object_key 格式错误，请先调用 POST /doc-studio/templates/media 上传 docx' })
  object_key: string

  @IsString()
  @MaxLength(100)
  name: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string
}

/** 更新模板元数据（不换原件） */
export class UpdateDocTemplateDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string

  @IsOptional()
  @IsString()
  @Matches(DOC_STUDIO_TEMPLATE_KEY_PATTERN, { message: 'object_key 格式错误，请先调用 POST /doc-studio/templates/media 上传 docx' })
  /** 可选：替换模板原件。替换后模板回到未编制状态，重新编制通过后版本号 +1 */
  object_key?: string

  @IsOptional()
  @IsString()
  @Matches(/^(enabled|disabled)$/, { message: 'status 只能是 enabled 或 disabled' })
  status?: 'enabled' | 'disabled'
}

/** 文档列表查询 */
export class ListDocDocumentsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20

  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string

  @IsOptional()
  @IsString()
  @Matches(DOC_DOCUMENT_STATUS_PATTERN, { message: 'status 仅支持文档状态及其逗号分隔组合' })
  status?: string

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  templateId?: number
}

/** 创建文档生成任务 */
export class CreateDocDocumentDto {
  @IsString()
  @MaxLength(200)
  title: string

  @Type(() => Number)
  @IsInt()
  templateId: number

  @IsOptional()
  @IsUUID()
  templateVersionId?: string

  /** 占位符取值：{ 键: 值 }，值为字符串；长内容支持换行 */
  @IsOptional()
  @IsObject()
  @Transform(({ value }) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}))
  fields?: Record<string, string>

  /** 生成要求补充说明 */
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  instruction?: string

  /** 素材对象键列表（须先用上传接口落盘） */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Matches(DOC_STUDIO_MATERIAL_KEY_PATTERN, { each: true, message: '素材引用格式错误' })
  materialKeys?: string[]

  @IsString()
  @Matches(/^[\w.:-]{8,120}$/, { message: 'idempotency_key 格式：8-120 位字母数字与 . _ : -' })
  idempotency_key: string

  /** Generation is automatic; false is rejected by the business service. */
  @IsOptional()
  @IsBoolean()
  autoStart?: boolean
}

/** 重新生成时允许覆盖的内容（编辑后重新生成） */
export class RegenerateDocDocumentDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  templateId?: number

  @IsOptional()
  @IsUUID()
  templateVersionId?: string

  @IsOptional()
  @IsObject()
  fields?: Record<string, string>

  @IsString()
  @Matches(/^[\w.:-]{8,120}$/)
  idempotency_key: string

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  instruction?: string

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Matches(DOC_STUDIO_MATERIAL_KEY_PATTERN, { each: true, message: '素材引用格式错误' })
  materialKeys?: string[]
}

export class DocFieldOverrideDto {
  @IsString()
  @MaxLength(200)
  key: string

  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string

  @IsOptional()
  @IsIn(['required', 'optional', 'manual'])
  policy?: 'required' | 'optional' | 'manual'

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  hint?: string
}

/** Compilation has no human wait state: inspect, trial render and validate in one call. */
export class CompileDocTemplateDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => DocFieldOverrideDto)
  overrides?: DocFieldOverrideDto[]
}

/** 单独上传一个素材（第一步落盘，返回 objectKey） */
export class UploadDocMaterialDto {
  @IsString()
  @IsOptional()
  fileName?: string
}

/** 素材对象键校验（供前端探测已存在对象） */
export class ProbeDocMaterialDto {
  @IsString()
  @Matches(DOC_STUDIO_MATERIAL_KEY_PATTERN, { message: 'object_key 格式错误' })
  object_key: string
}

/** 首次部署时的默认分类（之后由「分类管理」维护，不再受此常量约束） */
export const DOC_TEMPLATE_CATEGORIES = [
  '教学设计',
  '研究报告',
  '经营管理',
  '项目协作',
] as const

/** 分类名称（新增/重命名） */
export class SaveDocCategoryDto {
  @IsString()
  @MaxLength(24)
  name: string

  /** 重命名时的原名称；为空表示新增 */
  @IsOptional()
  @IsString()
  @MaxLength(24)
  original?: string
}

/** 分类排序 */
export class ReorderDocCategoryDto {
  @IsOptional()
  @IsString()
  @MaxLength(24)
  name?: string

  /** 移动步数：负数上移、正数下移，支持多步（如 -index 置顶） */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  offset?: number
}

/** 生成任务状态文案 */
export const DOC_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '生成中',
  interrupted: '已中断',
  recovering: '恢复中',
  done: '已完成',
  failed: '生成失败',
}

/** 嵌套 DTO 保留（供以后扩展多文件分批登记） */
export class DocMaterialItemDto {
  @IsString()
  @Matches(DOC_STUDIO_MATERIAL_KEY_PATTERN, { message: 'object_key 格式错误' })
  object_key: string
}

export class BatchDocMaterialsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DocMaterialItemDto)
  items: DocMaterialItemDto[]
}
