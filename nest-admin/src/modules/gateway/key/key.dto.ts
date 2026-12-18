import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'

/**
 * 模型 API Key DTO（详设 3.4-4 / 决策 3、6）
 *
 * 个人侧操作对象恒为当前登录用户（K1~K4、K10）；管理侧（K8 审计、跨用户
 * 启停/撤销、默认密钥调额）由 KeyAdminController 承载，需 key:manage。
 *
 * model_ids 为模型目录 id（平台侧），落 new-api 时映射为对外模型名并经
 * 有效授权集（M10）校验：选填范围必须 ⊆ 有效授权，越权直接拒绝。
 */

/** K1 创建密钥 */
export class KeyCreateDto {
  @ApiProperty({ description: '密钥名称（同一用户未撤销的密钥中唯一；「默认密钥」为系统保留名）' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name: string

  @ApiProperty({ description: '过期时间（ISO8601），不传表示永不过期', required: false })
  @IsOptional()
  @IsISO8601()
  expires_at?: string

  @ApiProperty({
    type: [Number],
    description: '模型白名单（模型目录 id，可选）；不传 = 全部有效授权模型。必须 ⊆ 本人有效授权集',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  model_ids?: number[]

  @ApiProperty({ description: 'IP 白名单（换行分隔，可选）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  allow_ips?: string

  @ApiProperty({ description: '是否不限额度，默认 true', required: false })
  @IsOptional()
  @IsBoolean()
  unlimited?: boolean

  @ApiProperty({ description: 'Key 可用额度上限（原始 quota 整数，500000 = 1 元）；unlimited=false 时必填', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quota_limit?: number
}

/** 编辑 Key 限制；expires_at=null 表示改为长期有效 */
export class KeyUpdateDto {
  @ApiProperty({ description: '密钥名称', required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name?: string

  @ApiProperty({ description: '过期时间（ISO8601）；null 表示永不过期', required: false, nullable: true })
  @IsOptional()
  @IsISO8601()
  expires_at?: string | null

  @ApiProperty({ type: [Number], description: '模型白名单（模型目录 id）', required: false })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  model_ids?: number[]

  @ApiProperty({ description: 'IP 白名单（换行分隔）；空字符串表示不限制', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  allow_ips?: string

  @ApiProperty({ description: '是否不限额度', required: false })
  @IsOptional()
  @IsBoolean()
  unlimited?: boolean

  @ApiProperty({ description: 'Key 可用额度上限（原始 quota 整数，500000 = 1 元）', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quota_limit?: number
}

/** K3 启用/停用 */
export class KeyStatusDto {
  @ApiProperty({ description: 'true 启用 / false 停用' })
  @IsBoolean()
  enabled: boolean
}

/** K8 管理审计列表 */
export class KeyAdminListDto {
  @ApiProperty({ description: '按平台用户过滤', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id?: number

  @ApiProperty({ description: '按状态过滤：active|disabled|expired|exhausted|revoked', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  status?: string

  @ApiProperty({ description: '按名称模糊过滤', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  keyword?: string
}

/** 密钥调额（个人/管理侧共用；上调/下调均可；不传 = 恢复不限量） */
export class KeyQuotaDto {
  @ApiProperty({
    description: '额度上限（原始 quota 整数，500000 = 1 元，人民币计价）；不传 = 恢复不限量',
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quota_limit?: number
}
