import { Module } from '@nestjs/common'

import { DatasourceModule } from '../datasource/datasource.module'
import { McpModule } from '../mcp/mcp.module'
import { NetdiskModule } from '../netdisk/netdisk.module'
import { PiToolsModule } from '../pi-tools/pi-tools.module'
import { MenuModule } from '../system/menu/menu.module'
import { RoleModule } from '../system/role/role.module'
import { UserModule } from '../user/user.module'

import { DsMcpService } from './ds-mcp.service'
import { McpAuthContextService } from './mcp-auth-context.service'
import { McpCapabilityController } from './mcp-capability.controller'
import { McpExternalController } from './mcp-external.controller'
import { McpToolCatalogService } from './mcp-tool-catalog.service'

/**
 * 对外 MCP 接入模块（外部客户端端点）。
 *
 * 路由：POST /mcp（无全局 api 前缀，见 main.ts setGlobalPrefix exclude）。
 * 功能：用「MCP 接入管理」密钥（Bearer）鉴权，对外暴露本系统内置工具
 * （OCR / 语音转录 / 视频抽帧）、网盘文件工具（文件列表 / 下载地址），以及
 * 数据源能力（DS-*，统一执行器），并记录调用使用日志。
 *
 * 鉴权上下文：McpAuthContextService 由 uid 还原 IAuthUser 与实时菜单权限；
 * 网盘工具额外校验 netdisk:manage:list / download，文件级 ACL 仍由网盘 service 负责；
 * 数据源能力按 sys_ds_role_capability 实时授权（admin 不短路），由统一执行器执行。
 *
 * 说明：该模块不挂 RouterModule 的 mcp 前缀，避免与 /api/mcp/* 管理接口路径冲突。
 * McpCapabilityController 挂在 `mcp` 控制器前缀下（GET /api/mcp/capabilities），
 * 与 /api/mcp/credential 等同属管理侧，共用 McpToolCatalogService 保证清单一致。
 */
@Module({
  imports: [
    // 复用三个内置工具服务
    PiToolsModule,
    // 复用密钥校验 verify / 使用日志 logUsage
    McpModule,
    // 网盘文件列表 / 下载地址
    NetdiskModule,
    // 数据源能力（统一执行器 + 能力/授权表）
    DatasourceModule,
    // 身份还原：用户、角色、菜单权限
    UserModule,
    RoleModule,
    MenuModule,
  ],
  controllers: [McpExternalController, McpCapabilityController],
  providers: [McpAuthContextService, DsMcpService, McpToolCatalogService],
})
export class McpExternalModule {}
