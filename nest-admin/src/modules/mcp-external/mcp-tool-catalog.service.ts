import { Injectable } from '@nestjs/common'

import { ToolOcrService } from '~/modules/pi-tools/tool-ocr.service'
import { ToolSpeechTranscribeService } from '~/modules/pi-tools/tool-speech-transcribe.service'
import { ToolVideoFrameService } from '~/modules/pi-tools/tool-video-frame.service'

import { DsMcpService } from './ds-mcp.service'
import { McpAuthContext, McpAuthContextService } from './mcp-auth-context.service'
import { McpToolDescriptor, NETDISK_TOOLS } from './mcp-external.tools'
import { canUseTool } from './mcp-permissions'

/** 可用能力的来源分类 */
export type McpToolCategory = 'builtin' | 'netdisk' | 'datasource'

/** 管理侧「可用 MCP 能力」条目 */
export interface McpCapabilityItem {
  name: string
  title: string
  description: string
  category: McpToolCategory
  readOnly: boolean
}

/** 管理侧分页结果（与 usage-logs 同形） */
export interface McpCapabilityPage {
  items: McpCapabilityItem[]
  total: number
  page: number
  pageSize: number
}

/** 每页条数默认值与上限，与 PagerDto 保持一致 */
const DEFAULT_PAGE_SIZE = 10
const MAX_PAGE_SIZE = 100

/**
 * 可用 MCP 工具清单的唯一计算入口。
 *
 * 对外端点 `POST /mcp` 的 tools/list 与管理侧 `GET /api/mcp/capabilities` 共用本服务，
 * 避免两处各写一份导致「页面看到的工具」与「客户端实际可用工具」不一致。
 *
 * 清单由三段构成，顺序固定：
 *   1. 内置工具（OCR / 语音转录 / 视频抽帧）——只要求有效身份，不看菜单权限；
 *   2. 网盘工具——按菜单权限点过滤（admin 放行，与 RbacGuard 语义一致）；
 *   3. 数据源能力 `DS-*`——按 roleId 实时求交集，admin 不短路。
 */
@Injectable()
export class McpToolCatalogService {
  constructor(
    private readonly authContext: McpAuthContextService,
    private readonly dsMcp: DsMcpService,
    private readonly toolOcr: ToolOcrService,
    private readonly toolSpeechTranscribe: ToolSpeechTranscribeService,
    private readonly toolVideoFrame: ToolVideoFrameService,
  ) {}

  /** tools/list 用：按调用身份组装完整清单（不分类、不分页） */
  async listTools(context: McpAuthContext): Promise<McpToolDescriptor[]> {
    return [
      ...this.builtinTools(),
      ...this.netdiskTools(context),
      ...await this.dsMcp.listTools(context.roleIds),
    ]
  }

  /** 管理侧用：按 uid 还原身份后分页返回带分类的清单 */
  async listForUser(uid: number, page = 1, pageSize = DEFAULT_PAGE_SIZE): Promise<McpCapabilityPage> {
    const context = await this.authContext.resolve(uid)
    // 用户已被删除/禁用：等同于无可用能力，不抛错也不泄露账号状态
    const items = context ? await this.capabilities(context) : []

    const size = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE)
    const current = Math.max(page, 1)
    const start = (current - 1) * size

    return {
      items: items.slice(start, start + size),
      total: items.length,
      page: current,
      pageSize: size,
    }
  }

  /** 带分类的完整清单 */
  private async capabilities(context: McpAuthContext): Promise<McpCapabilityItem[]> {
    return [
      ...this.builtinTools().map(toItem('builtin')),
      ...this.netdiskTools(context).map(toItem('netdisk')),
      ...(await this.dsMcp.listTools(context.roleIds)).map(toItem('datasource')),
    ]
  }

  /** 内置三件套：只要求有效身份，不需要菜单权限 */
  private builtinTools(): McpToolDescriptor[] {
    return [
      ...this.toolOcr.manifest(),
      ...this.toolSpeechTranscribe.manifest(),
      ...this.toolVideoFrame.manifest(),
    ]
  }

  /** 当前身份有权使用的网盘工具 */
  private netdiskTools(context: McpAuthContext): McpToolDescriptor[] {
    return NETDISK_TOOLS.filter(tool => canUseTool(tool.name, context.user.roles, context.permissions))
  }
}

/** 工具描述 → 页面条目；readOnly 取注解，缺省视为只读 */
function toItem(category: McpToolCategory) {
  return (tool: McpToolDescriptor): McpCapabilityItem => ({
    name: tool.name,
    title: tool.title,
    description: tool.description ?? '',
    category,
    readOnly: tool.annotations?.readOnlyHint !== false,
  })
}
