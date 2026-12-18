import { ApiProperty, PartialType } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator'
import { isEmpty } from 'lodash'

import { PagerDto } from '~/common/dto/pager.dto'

export class UserDto {
  @ApiProperty({ description: '头像' })
  @IsOptional()
  @IsString({ message: '头像必须是字符串' })
  avatar?: string

  @ApiProperty({ description: '登录账号', example: 'admin' })
  @IsNotEmpty({ message: '用户名不能为空' })
  @IsString({
    message: args => (!args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名必须是字符串'),
  })
  @Matches(/^[\s\S]+$/, { message: '用户名不能为空' })
  @MinLength(4, {
    message: args =>
      !args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名长度不能少于 4 个字符',
  })
  @MaxLength(20, {
    message: args =>
      !args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名长度不能超过 20 个字符',
  })
  username: string

  @ApiProperty({ description: '登录密码', example: 'a123456' })
  @IsOptional()
  @Matches(/^\S*(?=\S{6})(?=\S*\d)(?=\S*[A-Z])\S*$/i, {
    message: '密码必须包含数字和字母，长度为 6-16 位',
  })
  password: string

  @ApiProperty({ description: '归属角色', type: [Number] })
  @ArrayNotEmpty({ message: '请至少选择一个角色' })
  @ArrayMinSize(1, { message: '请至少选择一个角色' })
  @ArrayMaxSize(3, {
    message: args =>
      Array.isArray(args.value) && args.value.length > 3 ? '角色最多选择 3 个' : '请至少选择一个角色',
  })
  roleIds: number[]

  @ApiProperty({ description: '归属大区', type: Number })
  @Type(() => Number)
  @IsInt({ message: '归属大区必须是整数' })
  @IsOptional()
  deptId?: number

  @ApiProperty({ description: '昵称', example: 'admin' })
  @IsOptional()
  @IsString({ message: '昵称必须是字符串' })
  nickname: string

  @ApiProperty({ description: '邮箱', example: 'bqy.dev@qq.com' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @ValidateIf(o => !isEmpty(o.email))
  email: string

  @ApiProperty({ description: '手机号' })
  @IsOptional()
  @IsString({ message: '手机号必须是字符串' })
  phone?: string

  @ApiProperty({ description: 'QQ' })
  @IsOptional()
  @IsString({ message: 'QQ 号必须是字符串' })
  @Matches(/^[1-9]\d{4,10}$/, { message: 'QQ 号格式不正确' })
  @MinLength(5, { message: 'QQ 号长度不能少于 5 位' })
  @MaxLength(11, { message: 'QQ 号长度不能超过 11 位' })
  qq?: string

  @ApiProperty({ description: '备注' })
  @IsOptional()
  @IsString({ message: '备注必须是字符串' })
  remark?: string

  @ApiProperty({ description: '状态' })
  @IsIn([0, 1], { message: '状态只能是 0（启用）或 1（禁用）' })
  status: number

  @ApiProperty({ description: '是否审计人员（0=否，1=是）', default: 0 })
  @IsOptional()
  @IsIn([0, 1], { message: '是否审计人员只能是 0 或 1' })
  isAuditor?: number

  @ApiProperty({ description: '审计部门范围（部门 ID 数组，仅 isAuditor=1 时有效）', type: [Number] })
  @IsOptional()
  @IsArray({ message: '审计部门范围必须是数组' })
  @IsInt({ each: true, message: '审计部门 ID 必须是整数' })
  auditDeptIds?: number[]
}

export class UserUpdateDto extends PartialType(UserDto) {}

/**
 * 用户列表查询：关键字走 LIKE 模糊匹配，不能套用创建/更新侧的写入规则。
 * 复用 UserDto 会让 username 的「长度 ≥ 4」、email 的「必须是完整邮箱」等校验生效，
 * 输入 "z" 或邮箱片段就直接 422；查询侧只做类型与分页校验，查不到返回空列表即可。
 */
export class UserQueryDto extends PagerDto {
  @ApiProperty({ description: '用户名（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '用户名必须是字符串' })
  username?: string

  @ApiProperty({ description: '昵称（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '昵称必须是字符串' })
  nickname?: string

  @ApiProperty({ description: '邮箱（模糊匹配，可只输入片段）', required: false })
  @IsOptional()
  @IsString({ message: '邮箱必须是字符串' })
  email?: string

  @ApiProperty({ description: '手机号（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '手机号必须是字符串' })
  phone?: string

  @ApiProperty({ description: '备注（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '备注必须是字符串' })
  remark?: string

  @ApiProperty({ description: '归属大区', example: 1, required: false })
  @Type(() => Number)
  @IsInt({ message: '归属大区必须是整数' })
  @IsOptional()
  deptId?: number

  @ApiProperty({ description: '状态', example: 0, required: false })
  @Type(() => Number)
  @IsInt({ message: '状态必须是整数' })
  @IsOptional()
  status?: number
}
