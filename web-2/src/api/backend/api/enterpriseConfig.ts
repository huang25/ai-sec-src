import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

export interface EnterpriseConfig {
  platformLogoFull: string
  logoSingle: string
  name: string
  slogan: string
  loginBackground: string
}

export interface EnterpriseConfigScheme {
  id: number
  name: string
  isActive: boolean
  isBuiltin: boolean
  config: EnterpriseConfig
  createdAt: string
  updatedAt: string
}

/** 上传品牌图片到共享对象存储，返回 objectKey POST /api/system/enterprise-config/upload */
export async function enterpriseConfigAssetUpload(file: File, options?: RequestOptions) {
  const formData = new FormData()
  formData.append('file', file)
  return request<{ filename: string }>('/api/system/enterprise-config/upload', {
    method: 'POST',
    data: formData,
    requestType: 'form',
    ...(options || {}),
  })
}

/** 获取当前生效的企业配置（管理端，需登录） GET /api/system/enterprise-config */
export function enterpriseConfigGet(options?: RequestOptions) {
  return request<EnterpriseConfig>('/api/system/enterprise-config', {
    method: 'GET',
    ...(options || {}),
  })
}

/** 获取当前生效的企业配置（公开，免登录） GET /api/system/enterprise-config/public */
export function enterpriseConfigGetPublic(options?: RequestOptions) {
  return request<EnterpriseConfig>('/api/system/enterprise-config/public', {
    method: 'GET',
    showErrorMsg: false,
    ...(options || {}),
  })
}

/** 获取方案列表 GET /api/system/enterprise-config/scheme */
export function enterpriseConfigSchemeList(options?: RequestOptions) {
  return request<EnterpriseConfigScheme[]>('/api/system/enterprise-config/scheme', {
    method: 'GET',
    ...(options || {}),
  })
}

/** 新建方案 POST /api/system/enterprise-config/scheme */
export function enterpriseConfigSchemeCreate(body: { name: string, config: EnterpriseConfig }, options?: RequestOptions) {
  return request<EnterpriseConfigScheme>('/api/system/enterprise-config/scheme', {
    method: 'POST',
    data: body,
    ...(options || { successMsg: '方案已创建' }),
  })
}

/** 更新方案 PUT /api/system/enterprise-config/scheme/:id */
export function enterpriseConfigSchemeUpdate(id: number, body: { name?: string, config?: EnterpriseConfig }, options?: RequestOptions) {
  return request<EnterpriseConfigScheme>(`/api/system/enterprise-config/scheme/${id}`, {
    method: 'PUT',
    data: body,
    ...(options || { successMsg: '方案已保存' }),
  })
}

/** 删除方案 DELETE /api/system/enterprise-config/scheme/:id */
export function enterpriseConfigSchemeDelete(id: number, options?: RequestOptions) {
  return request<void>(`/api/system/enterprise-config/scheme/${id}`, {
    method: 'DELETE',
    ...(options || { successMsg: '方案已删除' }),
  })
}

/** 应用方案 POST /api/system/enterprise-config/scheme/:id/apply */
export function enterpriseConfigSchemeApply(id: number, options?: RequestOptions) {
  return request<void>(`/api/system/enterprise-config/scheme/${id}/apply`, {
    method: 'POST',
    ...(options || { successMsg: '方案已应用，刷新页面生效' }),
  })
}
