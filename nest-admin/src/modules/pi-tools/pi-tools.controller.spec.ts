import { NotFoundException } from '@nestjs/common'

import { PiToolsController } from './pi-tools.controller'

const REFERENCE_CODE = 'tool-business-reference-data'
const REFERENCE_TOOL = 'business_reference_data_rows'

const MANIFEST = [{ name: REFERENCE_TOOL, title: '读取数据源整表', description: '', inputSchema: {}, annotations: {} }]

function createController(referenceData: Record<string, any>) {
  const empty = { manifest: () => [] }
  return new PiToolsController(empty as any, empty as any, empty as any, referenceData as any)
}

function callTool(controller: PiToolsController, name: string, args: Record<string, unknown> = {}) {
  return controller.mcp(REFERENCE_CODE, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<any>
}

describe('piToolsController 内置数据源端点', () => {
  it('未知 server code 返回 404', async () => {
    const controller = createController({ manifest: jest.fn(), call: jest.fn() })
    await expect(controller.mcp('tool-unknown', { jsonrpc: '2.0', id: 1, method: 'tools/list' }))
      .rejects
      .toBeInstanceOf(NotFoundException)
  })

  it('tools/list 返回业务基础数据工具清单', async () => {
    const controller = createController({ manifest: () => MANIFEST, call: jest.fn() })
    const response = await controller.mcp(REFERENCE_CODE, { jsonrpc: '2.0', id: 1, method: 'tools/list' }) as any
    expect(response.result.tools).toEqual(MANIFEST)
  })

  it('白名单外的工具名返回 -32602', async () => {
    const controller = createController({ manifest: jest.fn(), call: jest.fn() })
    const response = await callTool(controller, 'parse_document')
    expect(response.error.code).toBe(-32602)
    expect(response.error.message).toContain('仅支持 business_reference_data_schema')
  })

  it('参数非法按 JSON-RPC 错误返回', async () => {
    const call = jest.fn().mockResolvedValue({ status: 'error', kind: 'invalid-arguments', message: 'invalid arguments: source or sourceId is required' })
    const controller = createController({ manifest: jest.fn(), call })
    const response = await callTool(controller, REFERENCE_TOOL)
    expect(response.error).toEqual({ code: -32602, message: 'invalid arguments: source or sourceId is required' })
  })

  it('查询失败走 isError，文本带业务标签', async () => {
    const call = jest.fn().mockResolvedValue({ status: 'error', kind: 'tool-error', message: '数据源「品名码」不存在或已删除' })
    const controller = createController({ manifest: jest.fn(), call })
    const response = await callTool(controller, REFERENCE_TOOL, { source: '品名码' })
    expect(response.result.isError).toBe(true)
    expect(response.result.content[0].text).toBe('数据源整表读取失败：数据源「品名码」不存在或已删除')
  })

  it('查询成功返回 structuredContent 与文本', async () => {
    const output = { source: '品名码', rows: [], count: 0 }
    const call = jest.fn().mockResolvedValue({ status: 'ok', output })
    const controller = createController({ manifest: jest.fn(), call })
    const response = await callTool(controller, REFERENCE_TOOL, { source: '品名码' })
    expect(response.result).toEqual({
      content: [{ type: 'text', text: JSON.stringify(output) }],
      structuredContent: output,
      isError: false,
    })
  })

  it('媒体工具仍要求 object_key', async () => {
    const controller = createController({ manifest: jest.fn(), call: jest.fn() })
    const response = await controller.mcp('tool-video-frame', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'extract_frames', arguments: {} },
    }) as any
    expect(response.error.code).toBe(-32602)
    expect(response.error.message).toContain('object_key')
  })
})
