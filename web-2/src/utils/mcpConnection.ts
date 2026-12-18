/** Personal MCP access always uses the origin visible in the user's browser. */
export function mcpConnection<T extends { mcpServiceUrl: string; configExample?: string }>(result: T, origin = window.location.origin): T {
  const mcpServiceUrl = `${new URL(origin).origin}/mcp`
  const oldUrl = result.mcpServiceUrl
  const replace = (value: unknown, key = ''): unknown => {
    if (Array.isArray(value)) return value.map(item => replace(item))
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, replace(item, field)]))
    if (typeof value === 'string' && ['url', 'serverUrl', 'endpoint'].includes(key)) {
      try {
        if (value === oldUrl || new URL(value).pathname.replace(/\/$/, '') === '/mcp') return mcpServiceUrl
      }
      catch { /* Keep unrelated custom configuration values. */ }
    }
    return value
  }
  let configExample = result.configExample
  if (configExample) {
    try { configExample = JSON.stringify(replace(JSON.parse(configExample)), null, 2) }
    catch { configExample = oldUrl ? configExample.split(oldUrl).join(mcpServiceUrl) : configExample }
  }
  return { ...result, mcpServiceUrl, ...(configExample === undefined ? {} : { configExample }) }
}
