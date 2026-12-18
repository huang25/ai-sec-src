// @ts-ignore
/* eslint-disable */

import { request, type RequestOptions } from '@/utils/request';

/**
 * 模型网关 · 模型 API Key（K1~K4、K10 个人侧「我的密钥」+ K8 管理侧）
 *
 * 说明：本文件手写维护（与 openapi 生成文件同目录、同风格）；
 * 个人侧全部为本人自助接口，列表只回指纹；默认密钥可经 gwKeyPlain 查回，
 * 自建密钥仅创建或换发成功时返回完整值；管理侧需 key:manage 权限。
 */

/** 密钥台账行（列表项；指纹形态，无明文） */
export interface GwKeyItem {
  id: number;
  userId: number;
  name: string;
  scene: 'user' | 'internal' | 'systest';
  /** 平台下发的默认密钥：明文可查回、不可删除只能停用 */
  isDefault: boolean;
  /** 指纹：前4***后4 */
  fingerprint: string;
  /** active|disabled|expired|exhausted|revoked（expired 为列表期推导） */
  status: string;
  /** 模型白名单快照（逗号分隔） */
  modelScope?: string;
  /** 白名单模型名数组（便捷展示） */
  modelNames?: string[];
  allowIps?: string;
  unlimited: boolean;
  /** null = 不限量 */
  quotaLimit?: number | null;
  /** 累计消耗（原始 quota，实时读 new-api tokens.used_quota；取不到为 null） */
  usedQuota?: number | null;
  /** 剩余额度（仅限量 Key 返回；不限量 Key 为 null） */
  remainQuota?: number | null;
  expiredAt?: string | null;
  revokedAt?: string | null;
  rotatedFrom?: number | null;
  replacedBy?: number | null;
  lastUsedAt?: string | null;
  /** 收敛服务因授权清空而禁用（授权恢复后自动解禁） */
  convergedDisabled?: boolean;
  createdAt: string;
  /** 仅管理侧列表返回 */
  username?: string;
}

export interface GwKeyListResult {
  items: GwKeyItem[];
  total: number;
}

export interface GwKeyCreateDto {
  name: string;
  /** ISO8601，不传 = 永不过期 */
  expires_at?: string;
  /** 模型白名单（模型目录 id），不传 = 全部有效授权模型；必须 ⊆ 本人有效授权集 */
  model_ids?: number[];
  /** IP 白名单（换行分隔） */
  allow_ips?: string;
  unlimited?: boolean;
  quota_limit?: number;
}

export interface GwKeyUpdateDto {
  name?: string;
  /** null 表示永不过期 */
  expires_at?: string | null;
  model_ids?: number[];
  allow_ips?: string;
  unlimited?: boolean;
  quota_limit?: number;
}

/** 创建响应：key 明文仅本次返回，后续任何接口不可再取 */
export interface GwKeyCreateResult {
  id: number;
  name: string;
  key: string;
  models: string[];
  expired_at?: string | null;
  /** OpenAI 兼容接入地址 */
  base_url: string;
  rotated_from?: number;
}

/** K10 查回默认密钥明文（可反复取回，仅平台下发的默认密钥） */
export interface GwKeyPlainResult {
  id: number;
  name: string;
  key: string;
  base_url: string;
}

export interface GwKeyAdminListParams {
  user_id?: number;
  status?: string;
  keyword?: string;
}

/** 密钥调额（个人/管理侧共用；不传 quota_limit = 恢复不限量） */
export interface GwKeyQuotaDto {
  quota_limit?: number;
}

/** 我的密钥列表 GET /api/gw/keys/self */
export async function gwKeySelfList(options?: RequestOptions) {
  return request<GwKeyListResult>('/api/gw/keys/self', {
    method: 'GET',
    ...(options || {}),
  });
}

export async function gwKeyAccessInfo(options?: RequestOptions) {
  return request<{ base_url: string }>('/api/gw/keys/access-info', { method: 'GET', ...options });
}

/** 创建密钥（明文一次性返回） POST /api/gw/keys */
export async function gwKeyCreate(body: GwKeyCreateDto, options?: RequestOptions) {
  return request<GwKeyCreateResult>('/api/gw/keys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 编辑本人密钥限制；默认密钥保留系统名称和自动模型授权。PUT /api/gw/keys/${id} */
export async function gwKeyUpdate(
  params: { id: number },
  body: GwKeyUpdateDto,
  options?: RequestOptions,
) {
  const { id } = params;

  return request<{ id: number; name: string }>(`/api/gw/keys/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 同步默认密钥到全部有效授权模型，保持原密钥值。 */
export async function gwKeySyncModels(params: { id: number }, options?: RequestOptions) {
  return request<GwKeyItem>(`/api/gw/keys/${params.id}/sync-models`, { method: 'POST', ...(options || {}) });
}

/** 管理侧同步默认密钥（key:manage）。 */
export async function gwKeyAdminSyncModels(params: { id: number }, options?: RequestOptions) {
  return request<GwKeyItem>(`/api/gw/admin/keys/${params.id}/sync-models`, { method: 'POST', ...(options || {}) });
}

/** 换发本人密钥 POST /api/gw/keys/${id}/rotate */
export async function gwKeyRotate(
  params: { id: number },
  body: GwKeyCreateDto,
  options?: RequestOptions,
) {
  const { id } = params;

  return request<GwKeyCreateResult>(`/api/gw/keys/${id}/rotate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** K10 查回默认密钥明文 POST /api/gw/keys/${id}/plain */
export async function gwKeyPlain(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;

  return request<GwKeyPlainResult>(`/api/gw/keys/${param0}/plain`, {
    method: 'POST',
    ...(options || {}),
  });
}

/** 管理侧查回任意用户密钥明文（key:manage；排查/代配置用） POST /api/gw/admin/keys/${id}/plain */
export async function gwKeyAdminPlain(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;

  return request<GwKeyPlainResult>(`/api/gw/admin/keys/${param0}/plain`, {
    method: 'POST',
    ...(options || {}),
  });
}

/** 启用/停用 POST /api/gw/keys/${id}/status */
export async function gwKeySetStatus(
  params: { id: number },
  body: { enabled: boolean },
  options?: RequestOptions,
) {
  const { id: param0 } = params;

  return request<{ id: number, status: string }>(`/api/gw/keys/${param0}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 撤销密钥 DELETE /api/gw/keys/${id}（默认密钥不可撤销只能停用） */
export async function gwKeyRevoke(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;

  return request<{ id: number, status: string }>(`/api/gw/keys/${param0}`, {
    method: 'DELETE',
    ...(options || {}),
  });
}

/** K8 管理审计列表（key:manage） GET /api/gw/admin/keys */
export async function gwKeyAdminList(
  params: GwKeyAdminListParams = {},
  options?: RequestOptions,
) {
  return request<GwKeyListResult>('/api/gw/admin/keys', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 管理侧跨用户启停（key:manage） POST /api/gw/admin/keys/${id}/status */
export async function gwKeyAdminSetStatus(
  params: { id: number },
  body: { enabled: boolean },
  options?: RequestOptions,
) {
  const { id: param0 } = params;

  return request<{ id: number, status: string }>(`/api/gw/admin/keys/${param0}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 管理侧跨用户撤销（key:manage） DELETE /api/gw/admin/keys/${id} */
export async function gwKeyAdminRevoke(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;

  return request<{ id: number, status: string }>(`/api/gw/admin/keys/${param0}`, {
    method: 'DELETE',
    ...(options || {}),
  });
}

/** 个人侧调额（本人任意未撤销密钥） PUT /api/gw/keys/${id}/quota */
export async function gwKeySetQuota(
  params: { id: number },
  body: GwKeyQuotaDto,
  options?: RequestOptions,
) {
  const { id: param0 } = params;

  return request<{ id: number, unlimited: boolean, quotaLimit: number | null }>(
    `/api/gw/keys/${param0}/quota`,
    {
      method: 'PUT',
      data: body,
      ...(options || {}),
    },
  );
}

/** 管理侧跨用户调额（key:manage；任意未撤销密钥） PUT /api/gw/admin/keys/${id}/quota */
export async function gwKeyAdminSetQuota(
  params: { id: number },
  body: GwKeyQuotaDto,
  options?: RequestOptions,
) {
  const { id: param0 } = params;

  return request<{ id: number, unlimited: boolean, quotaLimit: number | null }>(
    `/api/gw/admin/keys/${param0}/quota`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      data: body,
      ...(options || {}),
    },
  );
}
