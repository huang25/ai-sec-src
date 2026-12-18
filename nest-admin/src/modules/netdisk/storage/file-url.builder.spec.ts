import {
  buildFileBaseUrl,
  buildFileUrl,
  encodeObjectKey,
  normalizePathPrefix,
} from './file-url.builder'

const baseConfig = {
  accessDomain: 'aisec.csjzcc.top',
  accessPort: 8090,
  pathPrefix: '/files',
  storageRoot: 'ai-sec',
}

describe('file-url.builder', () => {
  it('按域名 + 端口 + path 前缀 + 存储根拼接', () => {
    expect(buildFileUrl('netdisk/', baseConfig))
      .toBe('http://aisec.csjzcc.top:8090/files/ai-sec/netdisk/')
  })

  it('逐段编码对象 key，保留空格与中文可访问', () => {
    expect(encodeObjectKey('/netdisk/报告 2026.pdf')).toBe('netdisk/%E6%8A%A5%E5%91%8A%202026.pdf')
  })

  it('publicBaseUrl 优先于自动拼接', () => {
    expect(buildFileBaseUrl({
      ...baseConfig,
      publicBaseUrl: 'https://cdn.example.com/assets/ai-sec/',
    })).toBe('https://cdn.example.com/assets/ai-sec')
  })

  it('useCdn 时使用 CDN 地址，未开启时回退 publicBaseUrl', () => {
    const config = {
      ...baseConfig,
      publicBaseUrl: 'http://public.example.com/files',
      cdnBaseUrl: 'https://cdn.example.com/files',
    }
    expect(buildFileUrl('netdisk/a.png', config, { useCdn: true }))
      .toBe('https://cdn.example.com/files/netdisk/a.png')
    expect(buildFileUrl('netdisk/a.png', config))
      .toBe('http://public.example.com/files/netdisk/a.png')
  })

  it('下载附带 disposition，预览不附带', () => {
    expect(buildFileUrl('netdisk/a.pdf', baseConfig, { filename: '报告.pdf' }))
      .toContain('response-content-disposition=attachment')
    expect(buildFileUrl('netdisk/a.pdf', baseConfig)).not.toContain('response-content-disposition')
  })

  it('域名已带端口时不再追加 accessPort，443 端口使用 https', () => {
    expect(buildFileBaseUrl({
      accessDomain: 'https://files.example.com:8443/',
      accessPort: 9000,
      pathPrefix: 'files',
      storageRoot: '/ai-sec/',
    })).toBe('https://files.example.com:8443/files/ai-sec')

    expect(buildFileBaseUrl({
      accessDomain: 'files.example.com',
      accessPort: 443,
      pathPrefix: '/files',
      storageRoot: 'ai-sec',
    })).toBe('https://files.example.com:443/files/ai-sec')
  })

  it('无可用基础地址时返回 null，由调用方回退预签名', () => {
    expect(buildFileUrl('netdisk/a.png', {})).toBeNull()
  })

  it('path 前缀统一补前导斜杠、去尾斜杠', () => {
    expect(normalizePathPrefix('files/')).toBe('/files')
    expect(normalizePathPrefix('/')).toBe('')
    expect(normalizePathPrefix('')).toBe('')
  })
})
