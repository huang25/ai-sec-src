import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsEmail,
  IsInt,
  IsMobilePhone,
  IsOptional,
  IsString,
} from 'class-validator'

export class ImageCaptchaDto {
  @ApiProperty({
    required: false,
    default: 100,
    description: '验证码宽度',
  })
  @Type(() => Number)
  @IsInt({ message: '宽度必须是整数' })
  @IsOptional()
  readonly width: number = 100

  @ApiProperty({
    required: false,
    default: 50,
    description: '验证码宽度',
  })
  @Type(() => Number)
  @IsInt({ message: '高度必须是整数' })
  @IsOptional()
  readonly height: number = 50
}

export class SendEmailCodeDto {
  @ApiProperty({ description: '邮箱' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  email: string
}

export class SendSmsCodeDto {
  @ApiProperty({ description: '手机号' })
  @IsMobilePhone('zh-CN', {}, { message: '手机号格式不正确' })
  phone: string
}

export class CheckCodeDto {
  @ApiProperty({ description: '手机号/邮箱' })
  @IsString({
    message: args => (!args.value || !String(args.value).trim() ? '账号不能为空' : '账号必须是字符串'),
  })
  account: string

  @ApiProperty({ description: '验证码' })
  @IsString({
    message: args => (!args.value || !String(args.value).trim() ? '验证码不能为空' : '验证码必须是字符串'),
  })
  code: string
}
