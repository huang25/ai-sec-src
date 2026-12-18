import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator'

const WORKFLOW_NAME_MESSAGE = '工作流标识需为 1–80 位字母、数字、下划线或短横线'

export class CreatePiWorkflowDto {
  @IsString({ message: WORKFLOW_NAME_MESSAGE })
  @Matches(/^[\w-]+$/, { message: WORKFLOW_NAME_MESSAGE })
  @Length(1, 80, { message: WORKFLOW_NAME_MESSAGE })
  name: string

  @IsString({ message: '说明必须是字符串' })
  @Length(1, 240, { message: '说明需为 1–240 个字符' })
  description: string

  @IsObject({ message: '工作流定义必须是 JSON 对象' })
  definition: Record<string, unknown>
}

export class SubmitPiRunDto {
  @IsString({ message: '任务内容必须是字符串' })
  @Length(1, 16000, { message: '任务内容需为 1–16000 个字符' })
  task: string

  @IsString({ message: '幂等键必须是字符串' })
  @Matches(/^[\w.:-]{8,120}$/, { message: '幂等键格式不正确' })
  idempotency_key: string

  @IsString({ message: '工作流标识必须是字符串' })
  @Matches(/^[\w-]+$/, { message: '工作流标识格式不正确' })
  @MaxLength(80, { message: '工作流标识不能超过 80 个字符' })
  workflow: string

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  resource_ids?: string[]

  @IsOptional()
  @IsBoolean()
  allow_output_export?: boolean
}

export class RegisterPiResourceDto {
  @IsString()
  @Length(1, 1024)
  object_key: string
}

export class RuntimeEventDto {
  @IsUUID()
  execution_id: string

  @IsString()
  @Length(1, 160)
  event_key: string

  @IsString()
  @Length(1, 60)
  type: string

  @IsObject()
  payload: Record<string, unknown>
}

export class ClaimPiRunDto {
  @IsOptional()
  @IsInt()
  recovery_protocol?: number

  @IsUUID()
  execution_id: string

  @IsObject()
  job: Record<string, unknown>
}

export class HeartbeatPiRunDto {
  @IsUUID()
  execution_id: string
}

export class PiRunActionDto {
  @IsString()
  @Matches(/^[\w.:-]{8,120}$/)
  request_id: string
}

export class PiRecoveryDataActionDto extends PiRunActionDto {
  @IsBoolean()
  confirm: boolean
}

export class PiMaintenanceResultDto extends HeartbeatPiRunDto {
  @IsString()
  @Length(8, 120)
  request_id: string

  @IsObject()
  result: Record<string, unknown>
}

export class PiToolCallDto {
  @IsOptional()
  @IsString()
  @Matches(/^[\w.:-]{1,160}$/)
  logical_call_id?: string

  @IsUUID()
  execution_id: string

  @IsString()
  @Length(1, 64)
  tool: string

  @IsObject()
  arguments: Record<string, unknown>
}

export class RuntimeArtifactDto {
  @IsUUID()
  execution_id: string

  @IsString()
  @Length(1, 400)
  path: string

  @IsString()
  @Length(0, 89478488)
  content: string
}
