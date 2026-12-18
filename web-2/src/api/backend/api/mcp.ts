/**
 * MCP 接入管理 API（手工编写，接口与 nest-admin src/modules/mcp 对应）
 * 规范同 @umijs/openapi 生成代码：request + method + params/data
 */

import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

/** 查看 MCP 密钥状态 GET /api/mcp/credential */
export async function mcpCredentialStatus(options?: RequestOptions) {
  return request<API.McpCredentialStatus>('/api/mcp/credential', {
    method: 'GET',
    ...(options || {}),
  })
}

/** 开通 MCP 密钥 POST /api/mcp/credential/activate */
export async function mcpCredentialActivate(options?: RequestOptions) {
  return request<API.McpCredentialResult>('/api/mcp/credential/activate', {
    method: 'POST',
    ...(options || { successMsg: '开通成功' }),
  })
}

/** 停用 MCP 密钥 POST /api/mcp/credential/disable */
export async function mcpCredentialDisable(options?: RequestOptions) {
  return request<any>('/api/mcp/credential/disable', {
    method: 'POST',
    ...(options || { successMsg: '停用成功' }),
  })
}

/** 重置 MCP 密钥 POST /api/mcp/credential/reset */
export async function mcpCredentialReset(options?: RequestOptions) {
  return request<API.McpCredentialResult>('/api/mcp/credential/reset', {
    method: 'POST',
    ...(options || { successMsg: '重置成功' }),
  })
}

/** 查询 MCP 使用记录 GET /api/mcp/usage-logs */
export async function mcpUsageLogs(params?: API.McpUsageLogParams, options?: RequestOptions) {
  return request<API.McpUsageLogResult>('/api/mcp/usage-logs', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  })
}

/** 查询当前用户可用的 MCP 能力（分页）GET /api/mcp/capabilities */
export async function mcpCapabilities(params?: API.McpCapabilityParams, options?: RequestOptions) {
  return request<API.McpCapabilityResult>('/api/mcp/capabilities', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  })
}
