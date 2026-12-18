import { request } from '@/utils/request'

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

/** 机器验收报告；仅服务端真实报告能够作为交付依据。 */
export interface DocValidationReport {
  passed: boolean
  checks: Array<{ code: string, passed: boolean, message: string, field?: string }>
  missingFields: string[]
  warnings: string[]
  scope: string
  engineVersion: string
  sourceHash: string
  contractHash: string
  contentHash?: string
  outputHash?: string
}

export type DocFieldPolicy = 'required' | 'optional' | 'manual'
export type DocTemplateCompileStatus = 'uncompiled' | 'compiling' | 'ready' | 'failed'

export interface DocTemplateField {
  key: string
  label: string
  kind: 'text' | 'section' | 'table_row' | 'tick'
  policy: DocFieldPolicy
  hint: string
  guide?: string
  columns?: Array<{ key: string, label: string, colIndex: number, required?: boolean }>
  options?: string[]
  group?: string
  fixedValue?: boolean
}

export interface DocSectionGuide {
  heading: string
  guide: string
  policy: DocFieldPolicy
}

export interface DocContractReview {
  source: 'ai' | 'deterministic'
  model?: string
  suggestionsHash?: string
  accepted: number
  rejected: Array<{ key: string, reason: string }>
  notes?: string
}

export interface CompiledDocTemplate {
  fields: DocTemplateField[]
  engineVersion: string
  sourceHash: string
  contractHash: string
  headings?: string[]
  sections?: DocSectionGuide[]
  review?: DocContractReview
}

export interface DocTemplateFieldOverride {
  key: string
  label?: string
  policy?: DocFieldPolicy
  hint?: string
}

export interface DocTemplateVersion {
  id: string
  version: number
  engineVersion?: string
  createdAt?: string
}

/** 模板占位符（上传阶段候选，编制后的字段以 contract 为准）。 */
export interface DocPlaceholder {
  key: string
  label: string
  /** text 文本 / section 正文章节 / table_row 表格动态行 / tick 勾选项 */
  kind: 'text' | 'section' | 'table_row' | 'tick'
  required: boolean
  /** 编制失败后仍保留策略，避免人工区域在重试时被退化为普通字段。 */
  policy?: DocFieldPolicy
  columns?: DocTemplateField['columns']
  hint: string
  sample: string
}

/**
 * 模板编制批次状态。
 *
 * status 是批次自身状态（只有工具原子领取才会 running），runStatus 是 PI 运行状态。
 * 两者不能互相替代：PI running 只代表工作流已启动，不代表模板引擎已领取任务。
 */
export interface DocTemplateCompileRun {
  compileExecutionId: string
  status: 'queued' | 'running' | 'done' | 'failed'
  runId: string | null
  runStatus: 'queued' | 'running' | 'interrupted' | 'recovering' | 'succeeded' | 'failed' | 'cancelled' | null
  error: string | null
  updatedAt?: string
}

/** 模板记录 */
export interface DocTemplate {
  id: number
  name: string
  category: string
  description: string | null
  fileName: string
  fileSize: string
  size: number
  hash: string
  /** 服务端返回的真实编制版本号，未编制时可能为 0。 */
  version: number
  status: 'enabled' | 'disabled'
  compileStatus: DocTemplateCompileStatus
  compiledVersionId: string | null
  compileReport: DocValidationReport | null
  /** 详情返回编制契约；列表不必携带完整字段。 */
  contract?: CompiledDocTemplate
  /** 详情可返回自动试渲染的 DOCX 地址。 */
  previewUrl?: string | null
  placeholders: DocPlaceholder[]
  placeholderCount: number
  writeTypes: Record<string, number>
  /** 章节结构（模板预览示意） */
  headings: string[]
  /** 最新编制批次与 PI 运行状态；未提交过编制时为 null。 */
  compileRun?: DocTemplateCompileRun | null
  /** 提交编制接口直接返回的异步任务标识。 */
  compileExecutionId?: string | null
  compileStage?: 'queued' | 'running' | 'done' | 'failed' | null
  runId?: string | null
  runStatus?: string | null
  createdBy: number
  createdAt: string
  updatedAt: string
}

/** 模板分类（分类管理弹框） */
export interface DocCategory {
  name: string
  templateCount: number
}

/** 上传模板的解析结果（第一步返回） */
export interface DocTemplateUploadResult {
  objectKey: string
  fileName: string
  fileSize: string
  size: number
  hash: string
  placeholders: DocPlaceholder[]
  writeTypes: Record<string, number>
  headings: string[]
  docTitle: string
  paragraphCount: number
  tableCount: number
}

/** 素材条目 */
export interface DocMaterial {
  objectKey: string
  fileName: string
  size: number
  /** docx / pdf / xlsx / pptx / csv / txt / md / image */
  mediaType: string
  fileSize?: string
}

/** 文档生成任务状态 */
export type DocDocumentStatus =
  | 'draft'
  | 'queued'
  | 'running'
  | 'interrupted'
  | 'recovering'
  | 'done'
  | 'failed'
  | 'needs_input'
  | 'validation_failed'
  | 'cancelled'

/** 文档记录 */
export interface DocDocument {
  id: number
  runId: string | null
  title: string
  templateId: number | null
  templateVersionId: string | null
  templateVersion?: number
  templateName: string
  templateCategory: string
  instruction: string | null
  fields: Record<string, string>
  materials: DocMaterial[]
  status: DocDocumentStatus
  /** 后端上报的实际执行阶段，未知阶段原样展示，不按时间猜测。 */
  stage: string
  validation: DocValidationReport | null
  outputHash?: string | null
  error: string | null
  docxFileName: string
  docxSize: number
  docxSizeLabel: string
  summary: Record<string, unknown> | null
  createdBy: number
  createdAt: string
  updatedAt: string
}

/** 文档详情（含下载地址） */
export interface DocDocumentDetail extends DocDocument {
  docxUrl: string | null
  /** 服务端裁决：已完成 + 验收通过 + 产物存在，前端下载/预览入口按此展示 */
  downloadable: boolean
}

/** 分页结果 */
export interface DocPage<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

/** 工作台摘要 */
export interface DocSummary {
  totalDocuments: number
  doneDocuments: number
  failedDocuments: number
  activeDocuments: number
  totalTemplates: number
}

// ---------------------------------------------------------------------------
// 权限常量
// ---------------------------------------------------------------------------

export const DOC_STUDIO_PERMISSIONS = {
  list: 'agent-app:doc-studio:list',
  submit: 'agent-app:doc-studio:submit',
} as const

/**
 * 列表单页上限（与后端 DTO 的 @Max(100) 一致）。
 *
 * 后端 ListDocTemplatesDto / ListDocDocumentsDto 对 pageSize 限了 100，
 * 超限会抛 422「每页条数不能大于 100」，因此翻页拉全量必须用这个值循环。
 */
export const DOC_PAGE_MAX_SIZE = 100

/** 单个模板上限 30 MiB（与后端一致） */
export const DOC_TEMPLATE_MAX_BYTES = 30 * 1024 * 1024
/** 单个素材上限 100 MiB（与后端一致） */
export const DOC_MATERIAL_MAX_BYTES = 100 * 1024 * 1024
/** 一次任务最多素材数 */
export const DOC_MATERIAL_MAX_COUNT = 30

/** 状态展示文案 */
export const DOC_STATUS_LABELS: Record<string, string> = {
  draft: '待生成',
  queued: '排队中',
  running: '生成中',
  interrupted: '已中断',
  recovering: '恢复中',
  done: '已完成',
  failed: '生成失败',
  needs_input: '资料不足',
  validation_failed: '验收未通过',
  cancelled: '已取消',
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export const docStudioApi = {
  /*
   * 分类接口走 `categories` 顶级前缀：`templates/categories` 会与
   * `templates/:id` 在 Fastify 路由树里冲突，导致静态路径整条 404。
   */

  /** 模板分类列表（含各分类模板数） */
  categories() {
    return request<DocCategory[]>('/api/doc-studio/categories', { method: 'GET' })
  },

  /** 新增 / 重命名分类 */
  saveCategory(data: { name: string, original?: string }) {
    return request<{ name: string, renamedFrom: string | null }>('/api/doc-studio/categories', {
      method: 'POST',
      data,
    })
  },

  /** 分类排序（上移 -1 / 下移 1） */
  reorderCategory(data: { name?: string, offset?: number }) {
    return request<string[]>('/api/doc-studio/categories/reorder', { method: 'POST', data })
  },

  /** 删除分类 */
  removeCategory(name: string) {
    return request<{ name: string }>(`/api/doc-studio/categories/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    })
  },

  /** 第一步：上传 docx 模板并解析占位符 */
  uploadTemplate(file: Blob, fileName: string) {
    const form = new FormData()
    form.append('file', file, fileName)
    return request<DocTemplateUploadResult>('/api/doc-studio/templates/media', {
      method: 'POST',
      data: form,
      timeout: 120000,
    })
  },

  /** 第二步：登记模板 */
  createTemplate(data: {
    object_key: string
    name: string
    category?: string
    description?: string
  }) {
    return request<DocTemplate>('/api/doc-studio/templates', { method: 'POST', data, timeout: 60000 })
  },

  /** 模板列表 */
  listTemplates(params: {
    page?: number
    pageSize?: number
    query?: string
    category?: string
    status?: string
  } = {}) {
    return request<DocPage<DocTemplate>>('/api/doc-studio/templates', { method: 'GET', params })
  },

  /** 模板详情 */
  template(id: number) {
    return request<DocTemplate>(`/api/doc-studio/templates/${id}`, { method: 'GET' })
  },

  /**
   * 提交 AI-TEMPLATE-COMPILE 到 PI runtime。
   *
   * 只负责提交，返回 runId / compileExecutionId；编制结果由调用方轮询模板详情。
   * 超时只代表前端停止等待，不代表业务失败。
   */
  submitTemplateCompile(id: number, data: { overrides?: DocTemplateFieldOverride[] } = {}) {
    return request<DocTemplate>(`/api/doc-studio/templates/${id}/compile`, {
      method: 'POST',
      data,
      timeout: 120000,
    })
  },

  templateVersions(id: number) {
    return request<DocTemplateVersion[]>(`/api/doc-studio/templates/${id}/versions`, { method: 'GET' })
  },

  /** 模板原件下载地址 */
  templateDownload(id: number) {
    return request<{ fileName: string, url: string }>(`/api/doc-studio/templates/${id}/download`, { method: 'GET' })
  },

  /** 更新模板 */
  updateTemplate(id: number, data: {
    name?: string
    category?: string
    description?: string
    status?: 'enabled' | 'disabled'
    object_key?: string
  }) {
    return request<DocTemplate>(`/api/doc-studio/templates/${id}`, { method: 'PATCH', data })
  },

  /** 删除模板（被引用时改为停用） */
  deleteTemplate(id: number) {
    return request<{ id: number, disabled: boolean, message?: string }>(`/api/doc-studio/templates/${id}`, { method: 'DELETE' })
  },

  /** 上传素材 */
  uploadMaterial(file: Blob, fileName: string) {
    const form = new FormData()
    form.append('file', file, fileName)
    return request<DocMaterial>('/api/doc-studio/materials', {
      method: 'POST',
      data: form,
      timeout: 300000,
    })
  },

  /** 探测素材对象是否存在 */
  probeMaterial(objectKey: string) {
    return request<DocMaterial | null>('/api/doc-studio/materials/probe', {
      method: 'POST',
      data: { object_key: objectKey },
      timeout: 30000,
    })
  },

  /** 创建文档并提交工作流 */
  createDocument(data: {
    title: string
    templateId: number
    templateVersionId?: string
    fields?: Record<string, string>
    instruction?: string
    materialKeys?: string[]
    idempotency_key: string
    autoStart?: boolean
  }) {
    return request<{ id: number, runId: string | null, status: string }>('/api/doc-studio/documents', {
      method: 'POST',
      data,
      timeout: 60000,
    })
  },

  /** 文档列表 */
  listDocuments(params: {
    page?: number
    pageSize?: number
    query?: string
    /** 逗号分隔的文档状态集合 */
    status?: string
    category?: string
    templateId?: number
  } = {}) {
    return request<DocPage<DocDocument>>('/api/doc-studio/documents', { method: 'GET', params })
  },

  /** 文档详情 */
  document(id: number) {
    return request<DocDocumentDetail>(`/api/doc-studio/documents/${id}`, { method: 'GET' })
  },

  /** 重新生成（可携带编辑后的内容覆盖原台账） */
  regenerate(id: number, data: {
    title?: string
    templateId?: number
    templateVersionId?: string
    fields?: Record<string, string>
    instruction?: string
    materialKeys?: string[]
    idempotency_key: string
  }) {
    return request<{ id: number, runId: string, status: string }>(`/api/doc-studio/documents/${id}/regenerate`, {
      method: 'POST',
      data,
      timeout: 60000,
    })
  },

  /** 删除文档 */
  deleteDocument(id: number) {
    return request<{ id: number }>(`/api/doc-studio/documents/${id}`, { method: 'DELETE' })
  },

  /** 工作台摘要 */
  summary() {
    return request<DocSummary>('/api/doc-studio/summary', { method: 'GET' })
  },

  /**
   * 拉取全部模板（前端筛选，所以需要全量）。
   *
   * 后端单页上限 100，这里按页循环取完；用 total 判断是否还有下一页，
   * 同时用「空页」兜底，避免 total 与实际不一致时死循环。
   */
  async listAllTemplates(params: { query?: string, category?: string, status?: string } = {}) {
    const collected: DocTemplate[] = []
    for (let page = 1; ; page++) {
      const result = await docStudioApi.listTemplates({ ...params, page, pageSize: DOC_PAGE_MAX_SIZE })
      const items = result.items ?? []
      collected.push(...items)
      if (!items.length || collected.length >= (result.total ?? 0)) {
        break
      }
    }
    return collected
  },

  /** 拉取全部文档（分页循环，规则同 listAllTemplates） */
  async listAllDocuments(params: { query?: string, status?: string, category?: string, templateId?: number } = {}) {
    const collected: DocDocument[] = []
    for (let page = 1; ; page++) {
      const result = await docStudioApi.listDocuments({ ...params, page, pageSize: DOC_PAGE_MAX_SIZE })
      const items = result.items ?? []
      collected.push(...items)
      if (!items.length || collected.length >= (result.total ?? 0)) {
        break
      }
    }
    return collected
  },
}

/**
 * 过程流复用 piWorkflowApi.stream（/api/pi-workflows/runs/:id/stream），
 * 事件语义与「PI 工作流」「AI课程评测」一致。
 */
export { piWorkflowApi as docRunStream } from './piWorkflow'
