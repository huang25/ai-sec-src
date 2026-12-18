import { ApiProperty } from '@nestjs/swagger'

export class ImageCaptcha {
  @ApiProperty({ description: 'base64格式的svg图片' })
  img: string

  @ApiProperty({ description: '验证码对应的唯一ID' })
  id: string

  @ApiProperty({ description: '当前是否开启登录图形验证码' })
  enabled: boolean
}

export class LoginToken {
  @ApiProperty({ description: 'JWT身份Token' })
  token: string
}
