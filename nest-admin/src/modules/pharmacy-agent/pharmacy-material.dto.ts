import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

import { MATERIAL_CATEGORIES, MATERIAL_MAX_BATCH } from './pharmacy-material.constants'

const CATEGORY_FILTERS = ['all', 'uncategorized', ...MATERIAL_CATEGORIES] as const
const CATEGORY_VALUES = ['', ...MATERIAL_CATEGORIES] as const

/** 资料列表：分页 + 名称关键字 + 分类筛选 + 上传时间区间 */
export class ListPharmacyMaterialsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword: string = ''

  @IsOptional()
  @IsIn(CATEGORY_FILTERS, { message: '无效的资料分类' })
  category: string = 'all'

  /** 上传时间区间：起始日（YYYY-MM-DD，北京时间 00:00，含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '开始日期格式应为 YYYY-MM-DD' })
  startDate?: string

  /** 上传时间区间：结束日（YYYY-MM-DD，北京时间含当天） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '结束日期格式应为 YYYY-MM-DD' })
  endDate?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page: number = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([5, 10, 20], { message: '每页条数仅支持 5 / 10 / 20' })
  pageSize: number = 10
}

/** 修改分类；空字符串表示恢复「未分类」 */
export class UpdatePharmacyMaterialDto {
  @IsString()
  @IsIn(CATEGORY_VALUES, { message: '无效的资料分类' })
  category: string
}

/** 批量删除 / 批量下载的资料 id 集合 */
export class MaterialIdsDto {
  @IsArray()
  @ArrayNotEmpty({ message: '请先选择资料' })
  @ArrayMaxSize(MATERIAL_MAX_BATCH, { message: `单次最多操作 ${MATERIAL_MAX_BATCH} 份资料` })
  @Type(() => Number)
  @IsInt({ each: true, message: '资料 id 格式无效' })
  @Min(1, { each: true, message: '资料 id 格式无效' })
  ids: number[]
}
