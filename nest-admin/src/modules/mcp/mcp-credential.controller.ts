import { Controller, Get, Post, Query, Req } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { FastifyRequest } from 'fastify'

import { Idempotence } from '~/common/decorators/idempotence.decorator'
import { AllowAnon } from '~/modules/auth/decorators/allow-anon.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'

import { McpUsageLogQueryDto } from './mcp-credential.dto'
import { McpCredentialService } from './mcp-credential.service'

@ApiTags('MCP - 接入管理')
@Controller()
export class McpCredentialController {
  constructor(
    private readonly mcpCredentialService: McpCredentialService,
  ) {}

  @Get('credential')
  @ApiOperation({ summary: '查看 MCP 密钥状态' })
  @AllowAnon()
  async getStatus(@AuthUser('uid') uid: number, @Req() req: FastifyRequest) {
    return this.mcpCredentialService.getStatus(uid, req)
  }

  @Post('credential/activate')
  @ApiOperation({ summary: '开通 MCP 密钥' })
  @AllowAnon()
  @Idempotence({ expired: 30 })
  async activate(@AuthUser('uid') uid: number, @Req() req: FastifyRequest) {
    return this.mcpCredentialService.activate(uid, req)
  }

  @Post('credential/disable')
  @ApiOperation({ summary: '停用 MCP 密钥' })
  @AllowAnon()
  @Idempotence({ expired: 30 })
  async disable(@AuthUser('uid') uid: number) {
    await this.mcpCredentialService.disable(uid)
  }

  @Post('credential/reset')
  @ApiOperation({ summary: '重置 MCP 密钥' })
  @AllowAnon()
  @Idempotence({ expired: 30 })
  async reset(@AuthUser('uid') uid: number, @Req() req: FastifyRequest) {
    return this.mcpCredentialService.reset(uid, req)
  }

  @Get('usage-logs')
  @ApiOperation({ summary: '查询 MCP 使用记录' })
  @AllowAnon()
  async usageLogs(
    @AuthUser('uid') uid: number,
    @Query() dto: McpUsageLogQueryDto,
  ) {
    return this.mcpCredentialService.getUsageLogs(uid, dto.page, dto.pageSize)
  }
}
