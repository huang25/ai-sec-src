/**
 * 文件对外地址拼接（纯函数，无框架依赖）。
 *
 * 规则（优先级从高到低）：
 * 1. `cdnBaseUrl`：仅在 useCdn=true 时生效，作为完整基础 URL；
 * 2. `publicBaseUrl`：完整基础 URL，配置后不再拼接域名/端口/path 前缀/存储根；
 * 3. 自动拼接：`协议://accessDomain[:accessPort]` + `pathPrefix` + `storageRoot`。
 *
 * 三段都为空时返回 null，由调用方回退到预签名 URL，保证存量部署行为不变。
 */
export interface FileUrlConfig {
  accessDomain?: string | null
  accessPort?: number | null
  pathPrefix?: string | null
  storageRoot?: string | null
  publicBaseUrl?: string | null
  cdnBaseUrl?: string | null
}

export interface BuildFileUrlOptions {
  /** 是否优先使用 CDN 地址（预览/缩略图场景） */
  useCdn?: boolean
  /** 传入后追加 response-content-disposition，让浏览器按该文件名下载 */
  filename?: string
}

function trimTrailingSlashes(value?: string | null): string {
  return (value ?? '').trim().replace(/\/+$/, '')
}

function trimSlashes(value?: string | null): string {
  return (value ?? '').trim().replace(/^\/+|\/+$/g, '')
}

/** 统一 path 前缀：无前导斜杠时补上，去掉尾斜杠 */
export function normalizePathPrefix(prefix?: string | null): string {
  const value = trimSlashes(prefix)
  return value ? `/${value}` : ''
}

/** 解析访问源：域名可带协议，已带端口时不再追加 accessPort */
export function resolveAccessOrigin(config: FileUrlConfig): string | null {
  const domain = (config.accessDomain ?? '').trim()
  if (!domain)
    return null

  if (/^https?:\/\//i.test(domain))
    return trimTrailingSlashes(domain)

  const hasPort = /:\d+$/.test(domain)
  const port = config.accessPort && !hasPort ? `:${config.accessPort}` : ''
  // 端口 443 视为 HTTPS，其余默认 HTTP，与现有 MinIO 部署习惯保持一致
  const scheme = config.accessPort === 443 ? 'https' : 'http'
  return `${scheme}://${domain}${port}`
}

/** 计算对象 URL 的基础部分（不含对象 key），无可用配置时返回 null */
export function buildFileBaseUrl(
  config: FileUrlConfig,
  options: { useCdn?: boolean } = {},
): string | null {
  const cdnBaseUrl = trimTrailingSlashes(config.cdnBaseUrl)
  if (options.useCdn && cdnBaseUrl)
    return cdnBaseUrl

  const publicBaseUrl = trimTrailingSlashes(config.publicBaseUrl)
  if (publicBaseUrl)
    return publicBaseUrl

  const origin = resolveAccessOrigin(config)
  if (!origin)
    return null

  const pathSuffix = [
    trimSlashes(config.pathPrefix),
    trimSlashes(config.storageRoot),
  ].filter(Boolean).join('/')

  return pathSuffix ? `${origin}/${pathSuffix}` : origin
}

/** 对象 key 逐段编码，保留目录结尾斜杠 */
export function encodeObjectKey(key: string): string {
  const normalized = (key ?? '').replace(/^\/+/, '')
  if (!normalized)
    return ''
  const trailing = normalized.endsWith('/') ? '/' : ''
  const segments = trimmedSegments(normalized)
  return `${segments.map(encodeURIComponent).join('/')}${trailing}`
}

function trimmedSegments(value: string): string[] {
  return value.replace(/\/+$/, '').split('/')
}

/** attachment 头：filename 给老客户端兜底，filename* 保证中文名不出现乱码 */
export function buildAttachmentDisposition(filename: string): string {
  const fallback = filename
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

/**
 * 拼接文件对外地址。
 * @param key 对象存储 key（如 netdisk/docs/a.pdf）
 * @returns 拼接后的 URL；没有可用基础地址时返回 null
 */
export function buildFileUrl(
  key: string,
  config: FileUrlConfig,
  options: BuildFileUrlOptions = {},
): string | null {
  const baseUrl = buildFileBaseUrl(config, { useCdn: options.useCdn })
  if (!baseUrl)
    return null

  const encodedKey = encodeObjectKey(key)
  const url = encodedKey ? `${baseUrl}/${encodedKey}` : `${baseUrl}/`

  if (!options.filename)
    return url

  const disposition = buildAttachmentDisposition(options.filename)
  return `${url}?response-content-disposition=${encodeURIComponent(disposition)}`
}
