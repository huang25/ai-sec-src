import { Module } from '@nestjs/common'

import { RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'

import { ParamConfigModule } from '../system/param-config/param-config.module'
import { McpCredentialController } from './mcp-credential.controller'
import { McpCredentialEntity } from './mcp-credential.entity'
import { McpCredentialService } from './mcp-credential.service'
import { McpUsageLogEntity } from './mcp-usage-log.entity'

/**
 * MCP 接入管理模块（详设 V0.3 第 4.4 / 7.1 节）
 *
 * 路由：/api/mcp/**（RouterModule path='mcp' + 全局前缀 api）
 * 功能：个人中心 MCP 访问密钥生命周期管理（查看状态、开通、停用、重置、使用记录）
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([McpCredentialEntity, McpUsageLogEntity]),
    ParamConfigModule,
    RouterModule.register([
      { path: 'mcp', module: McpModule },
    ]),
  ],
  controllers: [McpCredentialController],
  providers: [McpCredentialService],
  exports: [McpCredentialService],
})
export class McpModule {}
