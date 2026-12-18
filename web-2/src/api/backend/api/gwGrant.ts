// @ts-ignore
/* eslint-disable */

import { request, type RequestOptions } from '@/utils/request';

/** 授权表单模型选项：grant:view 或 grant:manage，无需 gw:model:view。 */
export async function gwGrantModels(options?: RequestOptions) {
  return request<{ items: Pick<API.GwModel, 'id' | 'displayName' | 'status'>[] }>('/api/gw/grants/models', {
    method: 'GET',
    ...(options || {}),
  });
}

/**
 * 模型网关 · 模型授权（M7~M11）
 *
 * 说明：本文件手写维护（与 openapi 生成文件同目录、同风格）。
 * M7 是全量替换语义：items 里没有的存量 active 授权会被全部撤销。
 */

/** 授权台账查询 GET /api/gw/grants */
export async function gwGrantList(
  params: API.GwGrantListParams = {},
  options?: RequestOptions,
) {
  return request<API.GwGrantPageResult>('/api/gw/grants', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 全量替换对象授权集 POST /api/gw/grants */
export async function gwGrantReplace(
  body: API.GwGrantReplaceDto,
  options?: RequestOptions,
) {
  return request<API.GwGrantReplaceResult>('/api/gw/grants', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 撤销单条授权 POST /api/gw/grants/${param0}/revoke */
export async function gwGrantRevoke(
  params: { id: number },
  body: { reason?: string },
  options?: RequestOptions,
) {
  const { id: param0 } = params;

  return request<API.GwGrantRevokeResult>(`/api/gw/grants/${param0}/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 用户有效授权集（Key 表单数据源） GET /api/gw/grants/effective */
export async function gwGrantEffective(
  params: { user_id?: number } = {},
  options?: RequestOptions,
) {
  return request<API.GwGrantEffectiveResult>('/api/gw/grants/effective', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 收敛进度（Key 阶段前的占位实现） GET /api/gw/grants/converge/status */
export async function gwGrantConvergeStatus(options?: RequestOptions) {
  return request<API.GwGrantConvergeStatus>('/api/gw/grants/converge/status', {
    method: 'GET',
    ...(options || {}),
  });
}
