import type { EnterpriseConfig } from '@/api/backend/api/enterpriseConfig'
import defaultLogoFull from '@/assets/images/enterprise-logo-full.png'
import defaultLogoSingle from '@/assets/images/enterprise-logo-single.png'
import { uniqueSlash } from '@/utils/urlUtils'

export const EMPTY_ENTERPRISE_CONFIG: EnterpriseConfig = {
  platformLogoFull: '',
  logoSingle: '',
  name: '企业 AI 安全管理平台',
  slogan: '让 AI 连接有序，让安全管理有度',
  loginBackground: '',
}

/** 把后端返回的相对路径拼成可访问 URL；空值回退到内置默认资源 */
export function getBrandAssetUrl(path: string | null | undefined, fallback: string): string {
  const value = path?.trim()
  if (!value) {
    return fallback
  }
  if (/^(?:https?:|data:|blob:|\/\/)/i.test(value)) {
    return value
  }
  return uniqueSlash(import.meta.env.VITE_BASE_API_URL + value)
}

export function getPlatformLogoFullUrl(path?: string | null): string {
  return getBrandAssetUrl(path, defaultLogoFull)
}

export function getLogoSingleUrl(path?: string | null): string {
  return getBrandAssetUrl(path, defaultLogoSingle)
}

/** 登录背景没有默认值，空串表示用登录页内置的左右两张默认背景 */
export function getLoginBackgroundUrl(path?: string | null): string {
  const value = path?.trim()
  if (!value) {
    return ''
  }
  if (/^(?:https?:|data:|blob:|\/\/)/i.test(value)) {
    return value
  }
  return uniqueSlash(import.meta.env.VITE_BASE_API_URL + value)
}
