import { McpCredentialService } from './mcp-credential.service'

jest.mock('~/config', () => ({}))
jest.mock('~/modules/system/param-config/param-config.service', () => ({ ParamConfigService: class {} }))
jest.mock('~/utils', () => ({ generateRandomValue: () => 'test-secret' }))

describe('personal MCP public endpoint', () => {
  const service = new McpCredentialService(
    { get: () => ({ mcpServiceUrl: 'http://10.0.0.4:8080/mcp', mcpServicePath: '/mcp' }) } as any,
    { findValueByKey: async () => null } as any,
    {} as any,
    {} as any,
    {} as any,
  )

  it('uses the visiting origin instead of a configured internal address', async () => {
    const url = service.resolveMcpServiceUrl({ headers: { 'host': 'aisec.example.com:8090', 'x-forwarded-proto': 'https' }, protocol: 'http' } as any)
    expect(url).toBe('https://aisec.example.com:8090/mcp')
    expect(JSON.parse(await service.renderConfigTemplate(url, 'test-secret')).mcpServers['ai-sec']).toEqual({
      url: 'https://aisec.example.com:8090/mcp',
      headers: { Authorization: 'Bearer test-secret' },
    })
  })

  it('preserves a local browser port', () => {
    expect(service.resolveMcpServiceUrl({ headers: { host: 'localhost:5173' }, protocol: 'http' } as any)).toBe('http://localhost:5173/mcp')
  })
})
