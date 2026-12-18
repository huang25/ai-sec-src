import { ApiProperty } from '@nestjs/swagger'
import { IsString, Matches, MaxLength, MinLength } from 'class-validator'

export class PasswordUpdateDto {
  @ApiProperty({ description: '旧密码' })
  @IsString({ message: args => (!args.value ? '旧密码不能为空' : '旧密码必须是字符串') })
  @Matches(/^[\s\S]+$/, { message: '旧密码不能为空' })
  @MinLength(6, { message: args => (!args.value ? '旧密码不能为空' : '旧密码长度不能少于 6 位') })
  @MaxLength(20, { message: args => (!args.value ? '旧密码不能为空' : '旧密码长度不能超过 20 位') })
  oldPassword: string

  @ApiProperty({ description: '新密码' })
  @Matches(/^\S*(?=\S{6})(?=\S*\d)(?=\S*[A-Z])\S*$/i, {
    message: '密码必须包含数字和字母，长度为 6-16 位',
  })
  newPassword: string
}

export class UserPasswordDto {
  // @ApiProperty({ description: '管理员/用户ID' })
  // @IsEntityExist(UserEntity, { message: '用户不存在' })
  // @IsInt()
  // id: number

  @ApiProperty({ description: '更改后的密码' })
  @Matches(/^\S*(?=\S{6})(?=\S*\d)(?=\S*[A-Z])\S*$/i, {
    message: '密码必须包含数字和字母，长度为 6-16 位',
  })
  password: string
}

export class UserExistDto {
  @ApiProperty({ description: '登录账号' })
  @IsString({
    message: args => (!args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名必须是字符串'),
  })
  @Matches(/^[\w-]{4,16}$/, {
    message: args =>
      !args.value || !String(args.value).trim()
        ? '用户名不能为空'
        : '用户名只能包含字母、数字、下划线或短横线，长度 4-16 位',
  })
  @MinLength(4, {
    message: args =>
      !args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名长度不能少于 4 个字符',
  })
  @MaxLength(20, {
    message: args =>
      !args.value || !String(args.value).trim() ? '用户名不能为空' : '用户名长度不能超过 20 个字符',
  })
  username: string
}
