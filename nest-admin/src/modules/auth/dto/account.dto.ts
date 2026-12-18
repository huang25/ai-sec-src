import { ApiProperty, OmitType, PartialType, PickType } from '@nestjs/swagger'
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator'

import { MenuEntity } from '~/modules/system/menu/menu.entity'

export class AccountUnlockDto {
  @ApiProperty({ description: '当前账户的登录密码' })
  @IsString({ message: '密码必须是字符串' })
  @IsNotEmpty({ message: '密码不能为空' })
  password: string
}

export class AccountUpdateDto {
  @ApiProperty({ description: '用户昵称' })
  @IsString({ message: '昵称必须是字符串' })
  @IsOptional()
  nickname: string

  @ApiProperty({ description: '用户邮箱' })
  @IsOptional()
  @IsEmail({}, { message: '邮箱格式不正确' })
  email: string

  @ApiProperty({ description: '用户QQ' })
  @IsOptional()
  @IsString({ message: 'QQ 号必须是字符串' })
  @Matches(/^\d+$/, { message: 'QQ 号只能包含数字' })
  @MinLength(5, { message: 'QQ 号长度不能少于 5 位' })
  @MaxLength(11, { message: 'QQ 号长度不能超过 11 位' })
  qq: string

  @ApiProperty({ description: '用户手机号' })
  @IsOptional()
  @IsString({ message: '手机号必须是字符串' })
  phone: string

  @ApiProperty({ description: '用户头像' })
  @IsOptional()
  @IsString({ message: '头像必须是字符串' })
  avatar: string

  @ApiProperty({ description: '用户备注' })
  @IsOptional()
  @IsString({ message: '备注必须是字符串' })
  remark: string
}

export class ResetPasswordDto {
  @ApiProperty({ description: '临时token', example: 'uuid' })
  @IsString({ message: args => (!args.value ? '临时令牌不能为空' : '临时令牌必须是字符串') })
  accessToken: string

  @ApiProperty({ description: '密码', example: 'a123456' })
  @IsString({ message: args => (!args.value ? '密码不能为空' : '密码必须是字符串') })
  @Matches(/^\S*(?=\S{6})(?=\S*\d)(?=\S*[A-Z])\S*$/i, {
    message: args => (!args.value ? '密码不能为空' : '密码必须包含数字和字母，长度为 6-16 位'),
  })
  @MinLength(6, { message: args => (!args.value ? '密码不能为空' : '密码长度不能少于 6 位') })
  password: string
}

export class MenuMeta extends PartialType(OmitType(MenuEntity, ['parentId', 'createdAt', 'updatedAt', 'id', 'roles', 'path', 'name'] as const)) {
  title: string
}
export class AccountMenus extends PickType(MenuEntity, ['id', 'path', 'name', 'component'] as const) {
  meta: MenuMeta
}
