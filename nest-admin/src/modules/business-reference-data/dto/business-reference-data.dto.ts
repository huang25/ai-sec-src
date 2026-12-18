import type { RowHistoryReason } from '../lib/row-history'
import { Type } from 'class-transformer'
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, Validate, ValidateNested } from 'class-validator'
import { ReferenceIdConstraint } from '../lib/reference-id'

export class ListReferenceTableDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number

  /** 按名称模糊搜索（不匹配描述与标签） */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string

  /** 按标签筛选，多个标签用英文逗号分隔（任一匹配）；单标签长度上限 10 字由业务规则约束 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tag?: string

  /** 创建时间区间：起始日（YYYY-MM-DD，北京时间 00:00，含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '开始日期格式应为 YYYY-MM-DD' })
  startDate?: string

  /** 创建时间区间：结束日（YYYY-MM-DD，北京时间含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '结束日期格式应为 YYYY-MM-DD' })
  endDate?: string
}

export class CreateReferenceTableDto {
  @IsString()
  @MaxLength(100)
  name: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[]
}

export class UpdateReferenceTableDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[]
}

export class UpdateColumnDto {
  @IsOptional()
  @IsBoolean()
  active?: boolean

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string
}

export class ColumnActiveChangeDto {
  @Validate(ReferenceIdConstraint)
  columnId: string

  @IsBoolean()
  active: boolean
}

/** 批量切换有效列：一次提交多个开关，避免连续点击触发接口限流 */
export class UpdateColumnsBatchDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ColumnActiveChangeDto)
  changes: ColumnActiveChangeDto[]
}

export class ListRowsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number

  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string
}

export class CreateRowDto {
  /** columnId → 单元格值（全部按字符串处理） */
  @IsObject()
  cells: Record<string, string>
}

export class ListRowHistoryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number

  @IsOptional()
  @IsIn(['delete', 'reimport', 'restore'])
  reason?: RowHistoryReason

  @IsOptional()
  @IsUUID()
  batchId?: string
}

export class UpdateRowDto {
  @IsOptional()
  @IsObject()
  changes?: Record<string, string>

  /** 乐观锁：与行当前 updatedAt 不一致时拒绝保存 */
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string
}

export class BatchRowsDto {
  @IsArray()
  @Validate(ReferenceIdConstraint, { each: true })
  ids: string[]

  /** 批量移除当前行 */
  @IsIn(['delete'])
  action: string
}

export class RowFilterDto {
  @Validate(ReferenceIdConstraint)
  columnId: string

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  value?: string
}

/** 对外按列值查询：filters 为空表示取全部 */
export class QueryRowsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RowFilterDto)
  filters?: RowFilterDto[]

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number
}

export class ImportQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sheetName?: string

  /** 首次导入时的基础数据表名称（缺省取文件名） */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  /** 逗号分隔标签，导入后也可在编辑弹窗中调整 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tags?: string

  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  dryRun?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string

  /** 重导入时是否把增量数据（手工新增 / 追加）保留到当前表，缺省 true */
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  includeIncremental?: string

  /** 首次导入时取消的列：JSON 字符串数组，按表头文本匹配（表头可能含逗号，故不用逗号分隔） */
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  excludeColumns?: string
}
