import { Roles } from '~/modules/auth/auth.constant'
import { businessReferenceDataPermissions } from '~/modules/business-reference-data/business-reference-data.constant'
import { permissions as netdiskPermissions } from '~/modules/netdisk/manager/manage.controller'

import { MCP_BUSINESS_REFERENCE_DATA_LOOKUP, MCP_BUSINESS_REFERENCE_DATA_ROWS, MCP_BUSINESS_REFERENCE_DATA_SCHEMA, MCP_NETDISK_DOWNLOAD_URL, MCP_NETDISK_LIST_FILES } from './mcp-external.tools'

/**
 * 对外 MCP 工具 → 需要的菜单权限点。
 *
 * 未列出的工具只要求有效密钥（内置 OCR / 转录 / 抽帧保持原有行为）；
 * 列出的工具在 tools/list 与 tools/call 两处同时校验，与网页端按钮权限一致。
 */
export const MCP_TOOL_PERMISSIONS: Readonly<Record<string, string>> = {
  [MCP_NETDISK_LIST_FILES]: netdiskPermissions.LIST,
  [MCP_NETDISK_DOWNLOAD_URL]: netdiskPermissions.DOWNLOAD,
  [MCP_BUSINESS_REFERENCE_DATA_SCHEMA]: businessReferenceDataPermissions.READ,
  [MCP_BUSINESS_REFERENCE_DATA_LOOKUP]: businessReferenceDataPermissions.READ,
  [MCP_BUSINESS_REFERENCE_DATA_ROWS]: businessReferenceDataPermissions.READ,
}

/** 权限不足的 JSON-RPC 错误码：与 -32001（密钥无效）区分，客户端不必换密钥重试 */
export const MCP_PERMISSION_DENIED_CODE = -32003

/** 当前身份是否可用指定工具；管理员与 RbacGuard 语义一致，直接放行 */
export function canUseTool(tool: string, roles: string[] | undefined, permissions: string[]): boolean {
  const required = MCP_TOOL_PERMISSIONS[tool]
  if (!required)
    return true
  if (roles?.includes(Roles.ADMIN))
    return true
  return permissions.includes(required)
}

/** 数据源能力工具前缀 */
export const DS_TOOL_PREFIX = 'DS-'

/**
 * 数据源能力鉴权：**admin 不短路放行**（D8）。
 * 必须显式在 sys_ds_role_capability 中持有该 capability_code 才放行。
 * granted 为单次请求内预取的「调用者可访问能力编码集合」。
 */
export function canUseDsTool(toolName: string, granted: Set<string>): boolean {
  if (!toolName.startsWith(DS_TOOL_PREFIX))
    return false
  return granted.has(toolName.slice(DS_TOOL_PREFIX.length))
}
