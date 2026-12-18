import { ApiProperty } from '@nestjs/swagger'
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator'

export class EnterpriseConfigDto {
  @ApiProperty({ description: '平台完整 logo（登录页左上与顶栏，透明底）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  platformLogoFull?: string

  @ApiProperty({ description: '单独 logo（登录卡片图标，透明底）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  logoSingle?: string

  @ApiProperty({ description: '企业名称' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string

  @ApiProperty({ description: 'slogan' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  slogan?: string

  @ApiProperty({ description: '登录页背景图（留空使用默认背景）' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  loginBackground?: string
}
