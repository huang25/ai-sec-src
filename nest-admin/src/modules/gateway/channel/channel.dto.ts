import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator'

import { PagerDto } from '~/common/dto/pager.dto'

/** 渠道创建（C3，v2：类型暂只支持 OpenAI 兼容） */
export class ChannelCreateDto {
  @ApiProperty({ description: '渠道名称' })
  @IsNotEmpty()
  @IsString()
  name: string

  @ApiProperty({ description: '协议类型（v2 仅支持 OpenAI 兼容=1）', enum: [1], default: 1 })
  @IsOptional()
  @IsIn([1])
  type: number

  @ApiProperty({ description: '服务地址（填根地址即可，无需 /v1 后缀）' })
  @IsNotEmpty()
  @IsString()
  base_url: string

  @ApiProperty({ description: '认证凭据（仅创建/修改时提交，不回显）' })
  @IsString()
  key: string

  @ApiPropertyOptional({ description: '渠道模型清单（逗号分隔模型名）' })
  @IsOptional()
  @IsString()
  models: string

  @ApiPropertyOptional({ description: '模型映射 JSON：{"请求名":"上游名"}（前端表格序列化提交）' })
  @IsOptional()
  @IsString()
  model_mapping: string

  @ApiPropertyOptional({ description: '测试模型名（从模型清单中选）' })
  @IsOptional()
  @IsString()
  test_model: string

  @ApiPropertyOptional({ description: '优先级（预留，前端暂不暴露）' })
  @IsOptional()
  @IsInt()
  priority: number

  @ApiPropertyOptional({ description: '权重（预留，前端暂不暴露）' })
  @IsOptional()
  @IsInt()
  weight: number

  @ApiPropertyOptional({ description: '标签（统一 platform-managed）' })
  @IsOptional()
  @IsString()
  tag: string

  @ApiPropertyOptional({ description: '备注（选填，最长 255）' })
  @IsOptional()
  @IsString()
  remark: string

  @ApiPropertyOptional({ description: '初始状态：1 启用（默认）/ 2 手动禁用。创建时直接落库，避免新建渠道不在 new-api 内存缓存导致 status 接口 no-op' })
  @IsOptional()
  @IsIn([1, 2])
  @Type(() => Number)
  status: number
}

/** 渠道更新（v2）：字段可选，未传字段保持不变 */
export class ChannelUpdateDto {
  @ApiPropertyOptional({ description: '渠道名称' })
  @IsOptional()
  @IsString()
  name: string

  @ApiPropertyOptional({ description: '协议类型（v2 仅支持 OpenAI 兼容=1）' })
  @IsOptional()
  @IsIn([1])
  type: number

  @ApiPropertyOptional({ description: '服务地址（填根地址，无需 /v1 后缀；变更后需重测）' })
  @IsOptional()
  @IsString()
  base_url: string

  @ApiPropertyOptional({ description: '认证凭据（变更后需重测；空=不变）' })
  @IsOptional()
  @IsString()
  key: string

  @ApiPropertyOptional({ description: '渠道模型清单（逗号分隔）' })
  @IsOptional()
  @IsString()
  models: string

  @ApiPropertyOptional({ description: '模型映射 JSON（变更后需重测）' })
  @IsOptional()
  @IsString()
  model_mapping: string

  @ApiPropertyOptional({ description: '测试模型名' })
  @IsOptional()
  @IsString()
  test_model: string

  @ApiPropertyOptional({ description: '优先级（预留）' })
  @IsOptional()
  @IsInt()
  priority: number

  @ApiPropertyOptional({ description: '权重（预留）' })
  @IsOptional()
  @IsInt()
  weight: number

  @ApiPropertyOptional({ description: '备注（选填，最长 255）' })
  @IsOptional()
  @IsString()
  remark: string
}

/** 上游模型探测（直连 {base_url}/v1/models，新增/编辑渠道通用） */
export class ProbeModelsDto {
  @ApiProperty({ description: '上游服务地址（根地址，无需 /v1）' })
  @IsNotEmpty()
  @IsString()
  base_url: string

  @ApiProperty({ description: '上游认证凭据' })
  @IsNotEmpty()
  @IsString()
  key: string
}

/** 保存前预测试（直连 {base_url}/v1/chat/completions，创建/编辑表单用） */
export class TestRemoteDto extends ProbeModelsDto {
  @ApiPropertyOptional({ description: '草稿模型映射，请求名到上游名的 JSON 对象' })
  @IsOptional()
  @IsString()
  model_mapping?: string

  @ApiProperty({ description: '测试模型（从模型清单中选择）' })
  @IsNotEmpty()
  @IsString()
  model: string
}

/** 渠道列表查询（C1） */
export class ChannelListDto extends PagerDto {
  @ApiPropertyOptional({ description: '名称模糊搜索' })
  @IsOptional()
  @IsString()
  name: string

  @ApiPropertyOptional({ description: '状态筛选：1 启用 / 2 手动禁用 / 3 自动禁用' })
  @IsOptional()
  @IsIn([1, 2, 3])
  @Type(() => Number)
  status: number

  @ApiPropertyOptional({ description: '协议类型' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  type: number
}

/** 渠道启停（C5） */
export class ChannelStatusDto {
  @ApiProperty({ description: 'true 启用 / false 禁用' })
  @IsBoolean()
  enabled: boolean

  @ApiPropertyOptional({ description: '操作原因（写入审计日志）' })
  @IsOptional()
  @IsString()
  reason: string
}

/** 深度测试（C8） */
export class ChannelDeepTestDto {
  @ApiPropertyOptional({ description: '指定测试模型（默认渠道 test_model 或首个模型）' })
  @IsOptional()
  @IsString()
  model: string
}

/** 测试历史查询（C9） */
export class ChannelTestListDto extends PagerDto {
  @ApiPropertyOptional({ description: '过滤测试类型：connectivity|chat|stream|usage|tools|full' })
  @IsOptional()
  @IsIn(['connectivity', 'chat', 'stream', 'usage', 'tools', 'full'])
  test_type: string
}
