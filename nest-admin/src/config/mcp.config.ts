import { ConfigType, registerAs } from '@nestjs/config'

import { env } from '~/global/env'

/**
 * MCP 服务配置（详设 V0.3 第 4.4 / 7.1 节）
 *
 * - mcpServiceUrl：无请求上下文时的服务端点兜底；个人设置按当前访问地址动态生成。
 * - mcpServicePath：MCP 服务路径，固定值 /mcp。
 * - configTemplateKey：TeleAgent 配置模板在 sys_config 表中的 key。
 */
export const mcpRegToken = 'mcp'

export const McpConfig = registerAs(mcpRegToken, () => ({
  /** MCP 服务地址（无请求上下文时兜底，个人设置按访问地址生成） */
  mcpServiceUrl: env('MCP_SERVICE_URL', ''),
  /** MCP 服务路径（固定） */
  mcpServicePath: env('MCP_SERVICE_PATH', '/mcp'),
  /** TeleAgent 配置模板在 sys_config 表中的 key */
  configTemplateKey: env('MCP_CONFIG_TEMPLATE_KEY', 'mcp_config_template'),
}))

export type IMcpConfig = ConfigType<typeof McpConfig>
