import { McpAuthContext } from './mcp-auth-context.service'
import { McpToolDescriptor, NETDISK_TOOLS } from './mcp-external.tools'
import { McpToolCatalogService } from './mcp-tool-catalog.service'

jest.mock('~/modules/pi-tools/tool-ocr.service', () => ({ ToolOcrService: class {} }))
jest.mock('~/modules/pi-tools/tool-speech-transcribe.service', () => ({ ToolSpeechTranscribeService: class {} }))
jest.mock('~/modules/pi-tools/tool-video-frame.service', () => ({ ToolVideoFrameService: class {} }))

function builtin(name: string, title: string): McpToolDescriptor {
  return {
    name,
    title,
    description: `${title} 说明`,
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  }
}

function dsTool(code: string, isWrite = false): McpToolDescriptor {
  return {
    name: `DS-${code}`,
    title: `${code} 能力`,
    description: `${code} 描述`,
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: !isWrite, destructiveHint: isWrite, idempotentHint: !isWrite },
  }
}

function context(roles: string[], permissions: string[], roleIds = [1]): McpAuthContext {
  return {
    user: { uid: 1, pv: 0, roles, isAuditor: 0 },
    permissions,
    roleIds,
  }
}

function createService(options: {
  dsTools?: McpToolDescriptor[]
  resolved?: McpAuthContext | null
}) {
  const ocr = { manifest: () => [builtin('parse_document', '解析文档图片（OCR）')] }
  const transcribe = { manifest: () => [builtin('transcribe_media', '语音转录')] }
  const frame = { manifest: () => [builtin('extract_frames', '视频抽帧')] }
  const dsMcp = { listTools: async () => options.dsTools ?? [] }
  const authContext = { resolve: async () => (options.resolved === undefined ? context(['admin'], []) : options.resolved) }

  return new McpToolCatalogService(
    authContext as any,
    dsMcp as any,
    ocr as any,
    transcribe as any,
    frame as any,
  )
}

describe('mcpToolCatalogService', () => {
  it('按内置 → 网盘 → 数据源顺序组装 tools/list', async () => {
    const catalog = createService({ dsTools: [dsTool('customer_lookup')] })
    const tools = await catalog.listTools(context(['admin'], []))

    expect(tools.map(t => t.name)).toEqual([
      'parse_document',
      'transcribe_media',
      'extract_frames',
      ...NETDISK_TOOLS.map(t => t.name),
      'DS-customer_lookup',
    ])
  })

  it('无网盘权限时只剩内置工具与已授权的数据源能力', async () => {
    const catalog = createService({ dsTools: [dsTool('a')] })
    const tools = await catalog.listTools(context(['user'], []))

    expect(tools.map(t => t.name)).toEqual([
      'parse_document',
      'transcribe_media',
      'extract_frames',
      'DS-a',
    ])
  })

  it('管理侧清单打上分类与只读标识', async () => {
    const catalog = createService({ dsTools: [dsTool('read_one'), dsTool('update_one', true)] })
    const page = await catalog.listForUser(1, 1, 100)

    const byCategory = (category: string) =>
      page.items.filter(item => item.category === category)

    expect(byCategory('builtin').map(i => i.name)).toEqual([
      'parse_document',
      'transcribe_media',
      'extract_frames',
    ])
    expect(byCategory('netdisk').map(i => i.name)).toEqual(NETDISK_TOOLS.map(t => t.name))
    expect(byCategory('datasource').map(i => [i.name, i.readOnly])).toEqual([
      ['DS-read_one', true],
      ['DS-update_one', false],
    ])
  })

  it('分页切片正确，且 total 不随页码变化', async () => {
    const catalog = createService({
      dsTools: [dsTool('a'), dsTool('b'), dsTool('c'), dsTool('d')],
    })

    const first = await catalog.listForUser(1, 1, 3)
    const second = await catalog.listForUser(1, 2, 3)

    // 3 内置 + 2 网盘 + 4 数据源 = 9
    expect(first.total).toBe(9)
    expect(second.total).toBe(9)
    expect(first.items).toHaveLength(3)
    expect(second.items).toHaveLength(3)
    const names = [...first.items, ...second.items].map(i => i.name)
    expect(new Set(names).size).toBe(6)
  })

  it('页码与每页条数越界时收敛到合法区间', async () => {
    const catalog = createService({ dsTools: [] })

    const page = await catalog.listForUser(1, 0, 953)

    expect(page.page).toBe(1)
    expect(page.pageSize).toBe(100)
  })

  it('用户不存在或已禁用时返回空清单', async () => {
    const catalog = createService({ resolved: null })

    const page = await catalog.listForUser(1, 1, 10)

    expect(page.items).toEqual([])
    expect(page.total).toBe(0)
  })

  it('网盘工具按菜单权限点过滤', async () => {
    const catalog = createService({ dsTools: [] })
    // 只给列表权限，不给下载权限
    const tools = await catalog.listTools(context(['user'], ['netdisk:manage:list']))

    const netdiskNames = tools.map(t => t.name).filter(n => n.startsWith('netdisk_'))
    expect(netdiskNames).toEqual(['netdisk_list_files'])
  })
})
