import { MinioConfig } from '~/config/minio.config'

import { MinioService } from './minio.service'

const minioConfig = {
  endPoint: '192.168.1.93',
  port: 9000,
  useSSL: false,
  accessKey: 'test-ak',
  secretKey: 'test-sk',
  bucket: 'ai-sec',
  region: 'us-east-1',
  partSize: 16 * 1024 * 1024,
  publicDomain: '',
  maxFileSize: 1024,
} as any

function createService(fileConfig: Record<string, unknown>, presignExpire = 43200) {
  const config = {
    id: 1,
    pathPrefix: '/files',
    accessDomain: null,
    accessPort: null,
    storageRoot: 'ai-sec',
    publicBaseUrl: null,
    cdnBaseUrl: null,
    updatedAt: null,
    ...fileConfig,
  }
  const service = new MinioService({ ...minioConfig, presignExpire }, {
    get: jest.fn().mockResolvedValue(config),
    getSync: jest.fn().mockReturnValue(config),
  } as any)
  return service
}

describe('minio signed download url', () => {
  it('使用对外域名签名并拼回 path 前缀', async () => {
    const service = createService({ accessDomain: 'aisec.csjzcc.top', accessPort: 8090 })

    const url = await service.getDownloadUrl('netdisk/a.pdf')

    expect(url.startsWith('http://aisec.csjzcc.top:8090/files/ai-sec/netdisk/a.pdf?')).toBe(true)
    expect(url).toContain('X-Amz-Signature=')
    expect(url).toContain('X-Amz-Expires=43200')
  })

  it('publicBaseUrl 含 bucket 时不会重复拼接', async () => {
    const service = createService({
      publicBaseUrl: 'https://files.example.com/files/ai-sec',
    })

    const url = await service.getDownloadUrl('netdisk/a.pdf')

    expect(url.startsWith('https://files.example.com/files/ai-sec/netdisk/a.pdf?')).toBe(true)
    expect(url).not.toContain('/ai-sec/ai-sec/')
  })

  it('未配置对外地址时用内部 endpoint 签名，保持原有兼容', async () => {
    const service = createService({})

    const url = await service.getDownloadUrl('netdisk/a.pdf')

    expect(url.startsWith('http://192.168.1.93:9000/ai-sec/netdisk/a.pdf?')).toBe(true)
    expect(url).toContain('X-Amz-Signature=')
  })

  it('下载时把 disposition 写进签名参数', async () => {
    const service = createService({ accessDomain: 'aisec.csjzcc.top', accessPort: 8090 })

    const url = await service.getDownloadUrl('netdisk/a.pdf', { filename: '报告.pdf' })

    const params = new URL(url).searchParams
    expect(params.get('response-content-disposition')).toMatch(/^attachment;/)
    expect(params.has('response-content-type')).toBe(false)
    // 签名参数整体编码一次，disposition 内部再编码一次
    const decoded = decodeURIComponent(decodeURIComponent(url))
    expect(decoded).toContain('filename*=UTF-8')
    expect(decoded).toContain('报告.pdf')
  })

  it('团队文件预览使用签名内的 PDF 类型和内联指令', async () => {
    const service = createService({ accessDomain: 'aisec.csjzcc.top', accessPort: 8090 })
    const url = new URL(await service.getDownloadUrl('netdisk/报告.PDF', { filename: '报告.PDF', inline: true }))

    expect(url.searchParams.get('response-content-disposition')).toBe('inline')
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf')
    expect(url.searchParams.has('X-Amz-Signature')).toBe(true)
  })

  it('非 PDF 文件不因预览选项改变原有附件指令', async () => {
    const service = createService({})
    const url = new URL(await service.getDownloadUrl('netdisk/page.html', { filename: 'page.html', inline: true }))

    expect(url.searchParams.get('response-content-disposition')).toMatch(/^attachment;/)
    expect(url.searchParams.has('response-content-type')).toBe(false)
  })

  it.each([[undefined, 43200], ['1800', 1800]])('按部署配置 %s 签发有效期为 %d 秒的链接', async (configured, expected) => {
    const env = { ...process.env }
    if (configured === undefined)
      delete env.MINIO_PRESIGN_TTL_SEC
    else
      Reflect.set(env, 'MINIO_PRESIGN_TTL_SEC', configured)
    const replacement = jest.replaceProperty(process, 'env', env)

    try {
      const service = createService({ publicBaseUrl: 'https://files.example.com' }, MinioConfig().presignExpire)
      const url = new URL(await service.getDownloadUrl('netdisk/a.pdf'))

      expect(service.downloadUrlTtlSeconds).toBe(expected)
      expect(url.searchParams.get('X-Amz-Expires')).toBe(String(expected))
    }
    finally {
      replacement.restore()
    }
  })
})
