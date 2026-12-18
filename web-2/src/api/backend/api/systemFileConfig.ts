// 文件配置 API
// 后端：nest-admin /api/system/file-config
// 说明：手写接口层，字段与后端 FileConfigView 保持一致。

import type { RequestOptions } from '@/utils/request'
import { request } from '@/utils/request'

export interface FileConfigEntity {
  id: number
  /** 对外访问 path 前缀，如 /files */
  pathPrefix: string
  /** 文件访问域名，可带协议与端口 */
  accessDomain: string | null
  /** 文件访问端口 */
  accessPort: number | null
  /** 存储根路径（桶名） */
  storageRoot: string
  /** 对外访问完整基础 URL，配置后优先于自动拼接 */
  publicBaseUrl: string | null
  /** CDN 加速地址 */
  cdnBaseUrl: string | null
  updatedAt: string | null
}

export type UpdateFileConfigPayload = Partial<Omit<FileConfigEntity, 'id' | 'updatedAt'>>

export interface FileUrlPreviewResult {
  baseUrl: string | null
  url: string | null
}

/** 获取文件配置 GET /api/system/file-config */
export async function fileConfigGet(options?: RequestOptions) {
  return request<FileConfigEntity>('/api/system/file-config', {
    method: 'GET',
    showSuccessMsg: false,
    ...(options || {}),
  })
}

/** 更新文件配置 POST /api/system/file-config */
export async function fileConfigUpdate(body: UpdateFileConfigPayload, options?: RequestOptions) {
  return request<FileConfigEntity>('/api/system/file-config', {
    method: 'POST',
    data: body,
    ...(options || { successMsg: '文件配置已保存' }),
  })
}

/** 按当前配置预览文件对外地址 GET /api/system/file-config/preview-url */
export async function fileConfigPreviewUrl(
  params: { key?: string, useCdn?: boolean },
  options?: RequestOptions,
) {
  return request<FileUrlPreviewResult>('/api/system/file-config/preview-url', {
    method: 'GET',
    params,
    showSuccessMsg: false,
    ...(options || {}),
  })
}
