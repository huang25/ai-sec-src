import { ApiProperty } from '@nestjs/swagger'
import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

/** 选择操作日志时间范围时，要求恰好两个元素、不超过 31 天。 */
@ValidatorConstraint({ name: 'isOperationLogTimeRange', async: false })
export class IsOperationLogTimeRange implements ValidatorConstraintInterface {
  validate(value: any, _args: ValidationArguments) {
    if (!Array.isArray(value) || value.length !== 2)
      return false
    if (!value[0] || !value[1])
      return false
    const start = new Date(value[0])
    const end = new Date(value[1])
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
      return false
    const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)
    return diffDays >= 0 && diffDays <= 31
  }

  defaultMessage(_args: ValidationArguments) {
    return '请选择完整的时间范围，且跨度不超过 31 天'
  }
}

export class LoginLogQueryDto extends PagerDto {
  @ApiProperty({ description: '用户名' })
  @IsString()
  @IsOptional()
  username: string

  @ApiProperty({ description: '登录IP' })
  @IsOptional()
  @IsString()
  ip?: string

  @ApiProperty({ description: '登录地点' })
  @IsOptional()
  @IsString()
  address?: string

  @ApiProperty({ description: '登录时间' })
  @IsOptional()
  @IsArray()
  time?: string[]
}

export class TaskLogQueryDto extends PagerDto {
  @ApiProperty({ description: '用户名' })
  @IsOptional()
  @IsString()
  username: string

  @ApiProperty({ description: '登录IP' })
  @IsString()
  @IsOptional()
  ip?: string

  @ApiProperty({ description: '登录时间' })
  @IsOptional()
  time?: string[]
}

export class CaptchaLogQueryDto extends PagerDto {
  @ApiProperty({ description: '用户名' })
  @IsOptional()
  @IsString()
  username: string

  @ApiProperty({ description: '验证码' })
  @IsString()
  @IsOptional()
  code?: string

  @ApiProperty({ description: '发送时间' })
  @IsOptional()
  time?: string[]
}

// ==================== 操作日志 ====================

export class OperationLogQueryDto extends PagerDto {
  @ApiProperty({ description: '操作者用户名（模糊）', required: false })
  @IsOptional()
  @IsString()
  operatorName?: string

  @ApiProperty({ description: '操作模块', required: false, example: 'user' })
  @IsOptional()
  @IsString()
  module?: string

  @ApiProperty({ description: '操作动作', required: false, example: 'create' })
  @IsOptional()
  @IsString()
  action?: string

  @ApiProperty({ description: '操作对象类型', required: false, example: 'user' })
  @IsOptional()
  @IsString()
  targetType?: string

  @ApiProperty({ description: '操作对象名称（模糊）', required: false })
  @IsOptional()
  @IsString()
  targetName?: string

  @ApiProperty({ description: '操作结果', required: false, enum: ['success', 'failed'] })
  @IsOptional()
  @IsString()
  @IsIn(['success', 'failed'])
  result?: string

  @ApiProperty({ description: '操作时间范围 [开始, 结束]，不传则查询全部，选择时跨度不超过 31 天', required: false, example: '["2026-10-01 00:00:00", "2026-10-25 23:59:59"]' })
  @IsOptional()
  @Validate(IsOperationLogTimeRange)
  @IsArray()
  time?: string[]
}

export class CreateOperationLogDto {
  @ApiProperty({ description: '日志来源：platform（平台操作）/ business（业务事件）/ system（系统自动）', default: 'platform' })
  @IsOptional()
  @IsString()
  @IsIn(['platform', 'business', 'system'])
  source?: string

  @ApiProperty({ description: '操作者用户 ID' })
  @IsInt()
  operatorId: number

  @ApiProperty({ description: '操作者用户名快照', required: false })
  @IsOptional()
  @IsString()
  operatorName?: string

  @ApiProperty({ description: '业务所属用户 ID（管理员代操作时记录）', required: false })
  @IsOptional()
  @IsInt()
  targetUserId?: number

  @ApiProperty({ description: '业务所属用户名快照', required: false })
  @IsOptional()
  @IsString()
  targetUserName?: string

  @ApiProperty({ description: '操作模块' })
  @IsString()
  module: string

  @ApiProperty({ description: '操作动作' })
  @IsString()
  action: string

  @ApiProperty({ description: '操作对象类型', required: false })
  @IsOptional()
  @IsString()
  targetType?: string

  @ApiProperty({ description: '操作对象 ID', required: false })
  @IsOptional()
  @IsString()
  targetId?: string

  @ApiProperty({ description: '操作对象名称快照', required: false })
  @IsOptional()
  @IsString()
  targetName?: string

  @ApiProperty({ description: '变更摘要（脱敏后）', required: false })
  @IsOptional()
  @IsString()
  summary?: string

  @ApiProperty({ description: '变更详情（脱敏后）', required: false })
  @IsOptional()
  @IsObject()
  detail?: Record<string, any>

  @ApiProperty({ description: '操作结果', required: false, default: 'success' })
  @IsOptional()
  @IsString()
  @IsIn(['success', 'failed'])
  result?: string

  @ApiProperty({ description: '失败原因', required: false })
  @IsOptional()
  @IsString()
  errorMsg?: string

  @ApiProperty({ description: '操作 IP', required: false })
  @IsOptional()
  @IsString()
  ip?: string

  @ApiProperty({ description: 'User-Agent', required: false })
  @IsOptional()
  @IsString()
  ua?: string

  @ApiProperty({ description: '请求标识', required: false })
  @IsOptional()
  @IsString()
  requestId?: string

  @ApiProperty({ description: '事件唯一标识（上报方提供，用于业务事件幂等去重）', required: false })
  @IsOptional()
  @IsString()
  eventId?: string

  @ApiProperty({ description: '关联任务标识', required: false })
  @IsOptional()
  @IsString()
  taskId?: string
}

export class BusinessEventDto {
  @ApiProperty({ description: '任务标识' })
  @IsString()
  taskId: string

  @ApiProperty({ description: '事件动作', enum: ['submit', 'confirm', 'approve', 'reject', 'complete', 'fail', 'cancel'] })
  @IsString()
  @IsIn(['submit', 'confirm', 'approve', 'reject', 'complete', 'fail', 'cancel'])
  action: string

  @ApiProperty({ description: '操作者用户 ID' })
  @IsInt()
  operatorId: number

  @ApiProperty({ description: '操作者用户名', required: false })
  @IsOptional()
  @IsString()
  operatorName?: string

  @ApiProperty({ description: '工作流版本', required: false })
  @IsOptional()
  @IsString()
  workflowVersion?: string

  @ApiProperty({ description: '目标系统', required: false })
  @IsOptional()
  @IsString()
  targetSystem?: string

  @ApiProperty({ description: '事件摘要', required: false })
  @IsOptional()
  @IsString()
  summary?: string

  @ApiProperty({ description: '事件详情', required: false })
  @IsOptional()
  @IsObject()
  detail?: Record<string, any>

  @ApiProperty({ description: '操作结果', required: false, default: 'success' })
  @IsOptional()
  @IsString()
  @IsIn(['success', 'failed'])
  result?: string

  @ApiProperty({ description: '失败原因', required: false })
  @IsOptional()
  @IsString()
  errorMsg?: string

  @ApiProperty({ description: '操作 IP', required: false })
  @IsOptional()
  @IsString()
  ip?: string

  @ApiProperty({ description: '请求标识（用于三元组去重，需求 B-R-86）', required: false })
  @IsOptional()
  @IsString()
  requestId?: string

  @ApiProperty({ description: '事件唯一标识（上报方提供，优先用于去重，需求 B-R-86）', required: false })
  @IsOptional()
  @IsString()
  eventId?: string
}
