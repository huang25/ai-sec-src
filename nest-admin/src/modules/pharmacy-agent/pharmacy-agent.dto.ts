import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator'

/** 提交识别（multipart 文件走 req.file() 解析，幂等键放 query） */
export class CreatePrescriptionDto {
  @IsString()
  @Matches(/^[\w.:-]{8,120}$/, { message: 'idempotency_key 格式：8-120 位字母数字与 . _ : -' })
  idempotency_key: string
}

/** 历史列表分页 */
export class ListPrescriptionsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 10
}
