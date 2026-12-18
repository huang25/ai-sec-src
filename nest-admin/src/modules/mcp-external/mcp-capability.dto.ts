import { ApiProperty } from '@nestjs/swagger'

import { PagerDto } from '~/common/dto/pager.dto'

import { McpCapabilityItem, McpToolCategory } from './mcp-tool-catalog.service'

/** 可用 MCP 能力查询（分页） */
export class McpCapabilityQueryDto extends PagerDto {}

/** 可用 MCP 能力条目 */
export class McpCapabilityItemDto implements McpCapabilityItem {
  @ApiProperty({ description: '工具名（MCP tools/list 中的 name）' })
  name: string

  @ApiProperty({ description: '工具标题' })
  title: string

  @ApiProperty({ description: '工具说明，与 tools/list 一致' })
  description: string

  @ApiProperty({ description: '来源分类：builtin|netdisk|datasource', enum: ['builtin', 'netdisk', 'datasource'] })
  category: McpToolCategory

  @ApiProperty({ description: '是否只读（数据源写入型能力为 false）' })
  readOnly: boolean
}

/** 可用 MCP 能力分页结果 */
export class McpCapabilityPageDto {
  @ApiProperty({ description: '当前页条目', type: [McpCapabilityItemDto] })
  items: McpCapabilityItem[]

  @ApiProperty({ description: '总条数' })
  total: number

  @ApiProperty({ description: '当前页码' })
  page: number

  @ApiProperty({ description: '每页条数' })
  pageSize: number
}
