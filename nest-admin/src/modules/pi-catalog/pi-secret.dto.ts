import { IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator'

const KINDS = ['bearer', 'header', 'basic'] as const
const STATUSES = ['active', 'disabled'] as const

export class CreatePiSecretDto {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_-]{1,79}$/)
  code: string

  @IsString()
  @Length(1, 120)
  name: string

  @IsIn(KINDS)
  kind: 'bearer' | 'header' | 'basic'

  @IsString()
  @MaxLength(8192)
  value: string
}

export class UpdatePiSecretDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string

  @IsOptional()
  @IsIn(KINDS)
  kind?: 'bearer' | 'header' | 'basic'

  @IsOptional()
  @IsString()
  @MaxLength(8192)
  value?: string

  @IsOptional()
  @IsIn(STATUSES)
  status?: 'active' | 'disabled'
}
