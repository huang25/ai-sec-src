import { ApiProperty } from '@nestjs/swagger'

import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator'

/**
 * 登录校验只判空。
 * 长度、字符构成等规则属于账号策略，若写在 DTO 上会随 422 响应原样返回给未认证请求方，
 * 相当于公开密码策略；具体规则只在注册/改密等已认证流程里校验。
 * 判空失败也不区分是用户名还是密码，避免据此枚举字段。
 */
const LOGIN_REQUIRED_MESSAGE = '用户名或密码不能为空'

export class LoginDto {
  @ApiProperty({ description: '用户名' })
  @IsString({ message: LOGIN_REQUIRED_MESSAGE })
  @Matches(/\S/, { message: LOGIN_REQUIRED_MESSAGE })
  username: string

  @ApiProperty({ description: '密码' })
  @IsString({ message: LOGIN_REQUIRED_MESSAGE })
  @Matches(/\S/, { message: LOGIN_REQUIRED_MESSAGE })
  password: string

  @ApiProperty({ description: '验证码标识', required: false })
  @IsOptional()
  @IsString({ message: '验证码标识必须是字符串' })
  captchaId?: string

  @ApiProperty({ description: '用户输入的验证码', required: false })
  @IsOptional()
  @IsString({ message: '验证码必须是字符串' })
  verifyCode?: string
}

export class RegisterDto {
  @ApiProperty({ description: '账号' })
  @IsString({
    message: args => (!args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名必须是字符串'),
  })
  username: string

  @ApiProperty({ description: '密码' })
  @IsString({ message: args => (!args.value ? '密码不能为空' : '密码必须是字符串') })
  @Matches(/^\S*(?=\S{6})(?=\S*\d)(?=\S*[A-Z])\S*$/i, {
    message: args => (!args.value ? '密码不能为空' : '密码必须包含数字和字母，长度为 6-16 位'),
  })
  @MinLength(6, { message: args => (!args.value ? '密码不能为空' : '密码长度不能少于 6 位') })
  @MaxLength(16, { message: args => (!args.value ? '密码不能为空' : '密码长度不能超过 16 位') })
  password: string

  @ApiProperty({ description: '语言', examples: ['EN', 'ZH'] })
  @IsString({ message: '语言必须是字符串' })
  lang: string
}
