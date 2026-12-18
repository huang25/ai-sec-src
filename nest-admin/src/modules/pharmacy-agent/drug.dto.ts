import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

/** 列表口径：pending=待核对（当前节点是我的数据）；reviewed=已核对（我节点通过核对过的数据） */
export type DrugReviewState = 'pending' | 'reviewed'

/** 入库队列口径（管理员 / IT 终审视角）：toStore=待入库（node≠stored）；inStore=已入库（node=stored） */
export type DrugStoreState = 'toStore' | 'inStore'

/** 药品识别模式：fast=快速（自适应）、precise=精准；作为一行提示词写入 PI task，由技能正文据此切换行为 */
export type DrugRecognizeMode = 'fast' | 'precise'

/** 重新识别请求体 */
export class RecognizeDrugDto {
  @IsIn(['fast', 'precise'])
  mode: DrugRecognizeMode
}

/** 导入 PDF 的识别模式（multipart 文件的非文件字段走 query，缺省按 fast 兼容老调用方） */
export class ImportModeQueryDto {
  @IsOptional()
  @IsIn(['fast', 'precise'])
  mode: DrugRecognizeMode = 'fast'
}

/**
 * 导入前查重：只传文件名（不传文件内容），用于在真正上传前提示「这几个已存在同名药品」。
 * 上限与单次导入文件数一致（50），避免被当成批量查询接口滥用。
 */
export class CheckImportDuplicateDto {
  @IsArray()
  @ArrayMaxSize(50, { message: '单次最多校验 50 个文件' })
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  fileNames: string[]
}

/** 药品列表分页查询 */
export class ListDrugsDto {
  @IsOptional()
  @IsString()
  search?: string

  @IsOptional()
  @IsString()
  status?: string

  @IsOptional()
  @IsString()
  node?: string

  /** 不传等价 pending，保持老调用方（字段核对上一条/下一条队列等）行为不变 */
  @IsOptional()
  @IsIn(['pending', 'reviewed'])
  reviewState?: DrugReviewState

  /** 入库队列口径：管理员 / IT 终审视角用「待入库 / 已入库」，与 reviewState 互斥（优先本参数） */
  @IsOptional()
  @IsIn(['toStore', 'inStore'])
  storeState?: DrugStoreState

  /**
   * 全量口径：`all` 表示不按队列/审批节点收敛，只过滤软删（可再叠加 status）。
   * 目前用于资料管理页的「切换药品」下拉——它要列全部药品，而不是某个队列。
   * 不传等价于按队列口径（保持老调用方行为不变）。
   */
  @IsOptional()
  @IsIn(['queue', 'all'])
  scope?: 'queue' | 'all'

  /** 导入时间区间：起始日（YYYY-MM-DD，北京时间 00:00，含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '开始日期格式应为 YYYY-MM-DD' })
  startDate?: string

  /** 导入时间区间：结束日（YYYY-MM-DD，北京时间含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '结束日期格式应为 YYYY-MM-DD' })
  endDate?: string

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 10
}

/** 操作记录分页查询（药品列表「操作记录」弹窗，按操作时间倒序） */
export class ListReviewLogsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 10
}

/** 暂存字段核对：批量保存字段值（fieldCode → 控件类型值，switch/checkbox 为布尔/数组） */
export class SaveDraftDto {
  @IsObject()
  values: Record<string, unknown>
}

/** 审核操作 */
export class ReviewActionDto {
  @IsString()
  action: 'pass' | 'reject' | 'save'

  @IsOptional()
  @IsString()
  comment?: string
}
