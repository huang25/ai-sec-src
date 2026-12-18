import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { AllowAnon } from '~/modules/auth/decorators/allow-anon.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'

import { McpCapabilityPageDto, McpCapabilityQueryDto } from './mcp-capability.dto'
import { McpToolCatalogService } from './mcp-tool-catalog.service'

/**
 * 个人设置页「可用 MCP 能力」查询。
 *
 * 与对外端点 `POST /mcp` 共用 McpToolCatalogService，保证页面清单与客户端 tools/list 一致。
 * 鉴权走登录态：`@AllowAnon()` 在此表示「需登录但不需要额外权限点」，与同模块
 * `credential` / `usage-logs` 一致；uid 来自 JWT，不经过 MCP 密钥。
 */
@ApiTags('MCP - 接入管理')
@Controller('mcp')
export class McpCapabilityController {
  constructor(private readonly catalog: McpToolCatalogService) {}

  @Get('capabilities')
  @ApiOperation({ summary: '查询当前用户可用的 MCP 能力（分页）' })
  @AllowAnon()
  async capabilities(
    @AuthUser('uid') uid: number,
    @Query() dto: McpCapabilityQueryDto,
  ): Promise<McpCapabilityPageDto> {
    return this.catalog.listForUser(uid, dto.page, dto.pageSize)
  }
}
