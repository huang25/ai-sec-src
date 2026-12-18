import { IsArray, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator'

/**
 * 技能内容只能通过上传压缩包（POST /pi-catalog/skills/upload）变更，
 * 这里的更新只覆盖元数据，正文与文件由对象存储侧的技能包决定。
 */
export class UpdatePiSkillDto {
  @IsOptional()
  @IsString({ message: '名称必须是字符串' })
  @Length(1, 120, { message: '名称需为 1–120 个字符' })
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: 'active' | 'disabled'

  /** 出网域名名单，人工填写；空数组表示不出网 */
  @IsOptional()
  @IsArray()
  egressAllowlist?: string[]
}
