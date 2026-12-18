import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

import { GwGrantSubjectType } from './grant.service'

/** 单条授权项 */
export class GrantItemDto {
  @ApiProperty({ description: '模型目录 id' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  model_id: number

  @ApiProperty({ description: '备注', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string

  @ApiProperty({ description: '过期时间（ISO8601），不传表示长期有效', required: false })
  @IsOptional()
  @IsISO8601()
  expires_at?: string
}

/**
 * M7 全量替换对象的授权集
 *
 * 幂等语义：以本次请求的 model_ids 为准——
 * 请求里没有的存量 active 授权全部撤销，请求里的全部补齐（已 active 的跳过）。
 */
export class GrantReplaceDto {
  @ApiProperty({ enum: GwGrantSubjectType, description: 'USER / ROLE' })
  @IsEnum(GwGrantSubjectType)
  subject_type: GwGrantSubjectType

  @ApiProperty({ description: '平台用户 id 或角色 id' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subject_id: number

  @ApiProperty({ type: [GrantItemDto], description: '授权集（全量替换，空数组 = 全部撤销）' })
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => GrantItemDto)
  items: GrantItemDto[]
}

/** M9 授权台账查询 */
export class GrantQueryDto extends PagerDto {
  @ApiProperty({ enum: GwGrantSubjectType, required: false })
  @IsOptional()
  @IsEnum(GwGrantSubjectType)
  subject_type?: GwGrantSubjectType

  @ApiProperty({ description: '对象 id（用户或角色）', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subject_id?: number

  @ApiProperty({ description: '模型目录 id', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  model_id?: number

  @ApiProperty({ description: '是否只看有效授权，默认 true（传 false 看全部含已撤销）', required: false })
  @IsOptional()
  @Transform(({ obj }) => {
    // 全局 ValidationPipe 开了 enableImplicitConversion：隐式转换先于 @Transform 执行，
    // 会把 query 字符串 'false' 按 Boolean 类型转成 true，value 形参拿到的已是污染值。
    // 故从原始 plain 对象 obj 上取值判定，保证 false 正确透传
    const raw = (obj as Record<string, unknown>)?.active_only
    if (raw === undefined || raw === null)
      return undefined
    if (typeof raw === 'boolean')
      return raw
    const s = String(raw).toLowerCase()
    if (s === 'true' || s === '1')
      return true
    if (s === 'false' || s === '0')
      return false
    return undefined
  })
  active_only?: boolean
}

/** M10 用户有效授权集查询 */
export class GrantEffectiveQueryDto {
  @ApiProperty({ description: '平台用户 id，缺省为当前登录用户', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id?: number
}
