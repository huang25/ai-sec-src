import { IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator'

export class CreatePiMcpServerDto {
  @IsString({ message: '标识必须是字符串' })
  @Matches(/^[a-z0-9][\w-]{1,79}$/i, {
    message: '标识必须为 2–80 位字母、数字、下划线或短横线，且以字母或数字开头',
  })
  code: string

  @IsString({ message: '名称必须是字符串' })
  @Length(1, 120, { message: '名称需为 1–120 个字符' })
  name: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  /** { type, url, headers, command, args, env, cwd, timeoutMs }，凭据为明文 */
  @IsObject({ message: '连接配置必须是 JSON 对象' })
  config: Record<string, unknown>

  @IsOptional()
  @IsArray()
  allowedTools?: string[]

  @IsOptional()
  @IsArray()
  egressAllowlist?: string[]
}

export class UpdatePiMcpServerDto {
  @IsOptional()
  @IsString({ message: '名称必须是字符串' })
  @Length(1, 120, { message: '名称需为 1–120 个字符' })
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  @IsOptional()
  @IsObject({ message: '连接配置必须是 JSON 对象' })
  config?: Record<string, unknown>

  @IsOptional()
  @IsArray()
  allowedTools?: string[]

  @IsOptional()
  @IsArray()
  egressAllowlist?: string[]

  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: 'active' | 'disabled'

  /** 乐观锁：不传表示不做并发校验 */
  @IsOptional()
  @IsInt()
  configVersion?: number
}
