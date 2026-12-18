import type { McpToolDescriptor } from '~/modules/mcp-external/mcp-external.tools'

import { Injectable } from '@nestjs/common'
import { ReferenceLookupService } from '~/modules/business-reference-data/services/lookup.service'
import {
  DATASOURCE_TOOLS,
  MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
  MCP_BUSINESS_REFERENCE_DATA_ROWS,
  MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
} from '~/modules/mcp-external/mcp-external.tools'

import { parseLookupArgs, parseRowsArgs, parseSchemaArgs } from './tool-business-reference-data.args'

/**
 * 内置工具 tool-business-reference-data：业务基础数据取数。
 *
 * 与对外 /mcp 共用同一套入参校验与查询实现，两个端点只在鉴权、审计与错误通道上不同：
 * - invalid-arguments：参数形状非法，调用方返回 JSON-RPC -32602；
 * - tool-error：查询业务失败，调用方走 isError 结果。
 */
export type ReferenceDataToolResult =
  | { status: 'ok', output: object }
  | { status: 'error', kind: 'invalid-arguments' | 'tool-error', message: string }

@Injectable()
export class ToolBusinessReferenceDataService {
  constructor(private readonly lookup: ReferenceLookupService) {}

  manifest(): McpToolDescriptor[] {
    return DATASOURCE_TOOLS
  }

  async call(name: string, args: Record<string, unknown>): Promise<ReferenceDataToolResult> {
    switch (name) {
      case MCP_BUSINESS_REFERENCE_DATA_SCHEMA:
        return await this.schema(args)
      case MCP_BUSINESS_REFERENCE_DATA_LOOKUP:
        return await this.lookupCodes(args)
      case MCP_BUSINESS_REFERENCE_DATA_ROWS:
        return await this.rows(args)
      default:
        return { status: 'error', kind: 'invalid-arguments', message: `unknown tool: ${name || '(missing name)'}` }
    }
  }

  private async schema(args: Record<string, unknown>): Promise<ReferenceDataToolResult> {
    const parsed = parseSchemaArgs(args)
    if (parsed.status === 'error')
      return { status: 'error', kind: 'invalid-arguments', message: parsed.message }
    try {
      return { status: 'ok', output: await this.lookup.schema(parsed.value) }
    }
    catch (error) {
      return { status: 'error', kind: 'tool-error', message: errorMessage(error) }
    }
  }

  private async lookupCodes(args: Record<string, unknown>): Promise<ReferenceDataToolResult> {
    const parsed = parseLookupArgs(args)
    if (parsed.status === 'error')
      return { status: 'error', kind: 'invalid-arguments', message: parsed.message }
    try {
      return { status: 'ok', output: await this.lookup.lookup(parsed.value.requests) }
    }
    catch (error) {
      return { status: 'error', kind: 'tool-error', message: errorMessage(error) }
    }
  }

  private async rows(args: Record<string, unknown>): Promise<ReferenceDataToolResult> {
    const parsed = parseRowsArgs(args)
    if (parsed.status === 'error')
      return { status: 'error', kind: 'invalid-arguments', message: parsed.message }
    try {
      return { status: 'ok', output: await this.lookup.rows(parsed.value) }
    }
    catch (error) {
      return { status: 'error', kind: 'tool-error', message: errorMessage(error) }
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
