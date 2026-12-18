// @ts-ignore
/* eslint-disable */

/**
 * 模型网关 API（手工编写，接口与 nest-admin src/modules/gateway 对应）
 * 规范同 @umijs/openapi 生成代码：request + method + params/data
 * */

import { request, type RequestOptions } from '@/utils/request';

export interface GwDashboardRow {
  day: string;
  user: string;
  userId: number;
  userName: string;
  userAvatar?: string;
  model: string;
  count: number;
  success: number;
  failures?: number;
  unknown?: number;
  attempts?: number;
  missingCapture?: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  quota: number;
  latencySum: number;
  latencyCount: number;
}

/** 性能与运行状态（台账口径，不随日期/模型筛选变化） */
export interface GwDashboardHealth {
  /** org=平台启用模型；self=本人可用模型（有效授权集） */
  models_enabled: number;
  /** 模型目录总数（分母） */
  models_total: number;
  /** org=组织启用 Key；self=本人启用 Key（status='active'） */
  keys_enabled: number;
  scope: 'org' | 'self';
}

export async function dashboardOverview(params: { start?: string; end?: string; scope: 'org' | 'self' }, options?: RequestOptions) {
  return request<{ rows: GwDashboardRow[]; can_view_org: boolean; health?: GwDashboardHealth | null }>('/api/gw/dashboard/overview', {
    method: 'GET', params, ...(options || {}),
  });
}

export type GwAuditCategory = 'channel' | 'model' | 'key' | 'authorization' | 'quota' | 'account';

export interface GwAuditRecord {
  id: number;
  operatorId: number;
  operatorName: string;
  source: 'user' | 'system';
  category: GwAuditCategory;
  action: string;
  targetType: string;
  targetId: string;
  targetName: string;
  targetUserId: number | null;
  targetUserName: string | null;
  summary: string;
  reason: string | null;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  channelNames?: Record<string, string>;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface GwAuditQueryParams {
  page?: number;
  pageSize?: number;
  category?: GwAuditCategory;
  action?: string;
  operator_id?: number;
  target_user_id?: number;
  operator_name?: string;
  target_user_name?: string;
  keyword?: string;
  start_timestamp?: number;
  end_timestamp?: number;
}

export interface GwAuditPageResult {
  items: GwAuditRecord[];
  total: number;
  page: number;
  pageSize: number;
}

/** 管理审计记录 GET /api/gw/audit-logs */
export async function gatewayAuditList(params: GwAuditQueryParams, options?: RequestOptions) {
  return request<GwAuditPageResult>('/api/gw/audit-logs', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 管理审计详情 GET /api/gw/audit-logs/${param0} */
export async function gatewayAuditDetail(params: { id: number }, options?: RequestOptions) {
  const { id } = params;
  return request<GwAuditRecord>(`/api/gw/audit-logs/${id}`, {
    method: 'GET',
    ...(options || {}),
  });
}

/** 导出完整筛选结果 GET /api/gw/audit-logs/export */
export async function gatewayAuditExport(params: GwAuditQueryParams, options?: RequestOptions) {
  return request<{ items: GwAuditRecord[]; total: number }>('/api/gw/audit-logs/export', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** ---------------- 渠道管理 ---------------- */

/** 渠道列表（响应剔除 key） GET /api/gw/channels */
export async function channelList(params: API.GwChannelListParams, options?: RequestOptions) {
  return request<API.GwChannelPageResult>('/api/gw/channels', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 渠道详情 GET /api/gw/channels/${param0} */
export async function channelInfo(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<API.GwChannel>(`/api/gw/channels/${param0}`, {
    method: 'GET',
    ...(options || {}),
  });
}

/** 直连上游探测模型清单 POST /api/gw/channels/probe-models（上游不可达时可能等到超时，前端放宽到 20s） */
export async function channelProbeModels(body: { base_url: string; key: string }, options?: RequestOptions) {
  return request<string[]>('/api/gw/channels/probe-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    timeout: 20_000,
    ...(options || {}),
  });
}

/** 保存前预连接测试 POST /api/gw/channels/test-remote（直连上游 chat/completions，前端放宽到 25s） */
export async function channelTestRemote(body: { base_url: string; key: string; model?: string; model_mapping?: string }, options?: RequestOptions) {
  return request<API.GwTestRemoteResult>('/api/gw/channels/test-remote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    timeout: 25_000,
    ...(options || {}),
  });
}

/** 创建渠道 POST /api/gw/channels */
export async function channelCreate(body: API.GwChannelCreateDto, options?: RequestOptions) {
  return request<{ id: number; model_sync?: API.GwChannelModelSync }>('/api/gw/channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '创建成功' }),
  });
}

/** 更新渠道 PUT /api/gw/channels/${param0} */
export async function channelUpdate(params: { id: number }, body: API.GwChannelUpdateDto, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<{ retest_required: boolean; model_sync?: API.GwChannelModelSync }>(`/api/gw/channels/${param0}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '更新成功' }),
  });
}

/** 渠道启停 POST /api/gw/channels/${param0}/status（可附操作原因，写入审计日志） */
export async function channelToggle(
  params: { id: number },
  body: { enabled: boolean; reason?: string },
  options?: RequestOptions,
) {
  return request<any>(`/api/gw/channels/${params.id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '操作成功' }),
  });
}

/** 删除渠道 DELETE /api/gw/channels/${param0}（可附操作原因，写入审计日志） */
export async function channelDelete(
  params: { id: number },
  body?: { reason?: string },
  options?: RequestOptions,
) {
  return request<any>(`/api/gw/channels/${params.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '删除成功' }),
  });
}

/** 深度测试 POST /api/gw/channels/${param0}/deep-test（后端最长 40s，前端放宽到 45s） */
export async function channelDeepTest(params: { id: number }, body: { model?: string }, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<API.GwDeepTestResult>(`/api/gw/channels/${param0}/deep-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    timeout: 45_000,
    ...(options || {}),
  });
}

/** 渠道测试历史 GET /api/gw/channels/${param0}/tests */
export async function channelTestHistory(params: API.GwTestHistoryParams, options?: RequestOptions) {
  const { id: param0, ...queryParams } = params;
  return request<API.GwTestRecordPageResult>(`/api/gw/channels/${param0}/tests`, {
    method: 'GET',
    params: { ...queryParams },
    ...(options || {}),
  });
}

/** ---------------- 模型目录 ---------------- */

/** 模型列表 GET /api/gw/models */
export async function modelList(params: API.GwModelListParams, options?: RequestOptions) {
  return request<API.GwModelPageResult>('/api/gw/models', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 我的可用模型（登录即可，有效授权 ∩ 模型启用 ∩ 账户已初始化） GET /api/gw/models/mine */
export async function modelMine(params: API.GwModelListParams, options?: RequestOptions) {
  return request<API.GwModelMinePageResult>('/api/gw/models/mine', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 模型详情 GET /api/gw/models/${param0} */
export async function modelInfo(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<API.GwModel>(`/api/gw/models/${param0}`, {
    method: 'GET',
    ...(options || {}),
  });
}

/** 修改模型计价 PUT /api/gw/models/${param0}/price */
export async function modelUpdatePrice(params: { id: number }, body: API.GwModelPriceUpdateDto, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<{ id: number; price: API.GwModelPriceDto }>(`/api/gw/models/${param0}/price`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || { successMsg: '计价已更新' }),
  });
}

/** ---------------- 会话记录（代理 new-api conversation_logs） ---------------- */

/** 会话记录列表 GET /api/gw/conversation-logs */
export async function conversationLogList(params: API.GwConversationLogListParams, options?: RequestOptions) {
  return request<API.GwConversationLogPageResult>('/api/gw/conversation-logs', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 导出筛选结果，最多 5000 条，不含正文 */
export async function conversationLogExport(params: API.GwConversationLogListParams, options?: RequestOptions) {
  return request<API.GwConversationLogPageResult>('/api/gw/conversation-logs/export', {
    method: 'GET', params: { ...params }, ...(options || {}),
  });
}

/** 会话记录详情 GET /api/gw/conversation-logs/${param0} */
export async function conversationLogDetail(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<API.GwConversationLog>(`/api/gw/conversation-logs/${param0}`, {
    method: 'GET',
    ...(options || {}),
  });
}

/** 会话 trace 时间线（按会话 ID 分组） GET /api/gw/conversation-logs/trace/${param0} */
export async function conversationLogTrace(params: { id: number }, options?: RequestOptions) {
  const { id: param0 } = params;
  return request<API.GwConversationLogTraceGroup[]>('/api/gw/conversation-logs/trace/' + param0, {
    method: 'GET',
    ...(options || {}),
  });
}

/** ---------------- 账户与额度 ---------------- */

/** 账户列表 GET /api/gw/accounts */
export async function accountList(params: API.GwAccountListParams, options?: RequestOptions) {
  return request<API.GwAccountPageResult>('/api/gw/accounts', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 员工模型与额度聚合列表 GET /api/gw/employees */
export async function employeeList(params: API.GwEmployeeListParams, options?: RequestOptions) {
  return request<API.GwEmployeePageResult>('/api/gw/employees', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 账户详情 GET /api/gw/accounts/${param0} */
export async function accountInfo(params: { userId: number }, options?: RequestOptions) {
  const { userId: param0 } = params;
  return request<API.GwAccountDetail>(`/api/gw/accounts/${param0}`, {
    method: 'GET',
    ...(options || {}),
  });
}

/** 额度调整 POST /api/gw/quota/users/${param0}/adjust */
export async function quotaAdjust(
  params: { userId: number },
  body: API.GwQuotaAdjustDto,
  options?: RequestOptions,
) {
  const { userId: param0 } = params;
  return request<{ before: number; after: number; mode: string; value: number }>(
    `/api/gw/quota/users/${param0}/adjust`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: body,
      ...(options || { successMsg: '调整成功' }),
    },
  );
}

/** 批量调整额度 POST /api/gw/quota/batch-adjust */
export async function quotaBatchAdjust(
  body: API.GwQuotaBatchAdjustDto,
  options?: RequestOptions,
) {
  return request<API.GwQuotaBatchAdjustResult>('/api/gw/quota/batch-adjust', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    ...(options || {}),
  });
}

/** 调整流水 GET /api/gw/quota/users/${param0}/journal */
export async function quotaJournal(params: API.GwQuotaJournalParams, options?: RequestOptions) {
  const { userId: param0, ...queryParams } = params;
  return request<API.GwJournalPageResult>(`/api/gw/quota/users/${param0}/journal`, {
    method: 'GET',
    params: { ...queryParams },
    ...(options || {}),
  });
}

/** 全员额度调整记录 GET /api/gw/quota/journal */
export async function quotaJournalAll(params: Omit<API.GwQuotaJournalParams, 'userId'> = {}, options?: RequestOptions) {
  return request<API.GwJournalPageResult>('/api/gw/quota/journal', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 我的余额 GET /api/gw/quota/self */
export async function quotaSelf(options?: RequestOptions) {
  return request<API.GwAccountDetail>('/api/gw/quota/self', {
    method: 'GET',
    ...(options || {}),
  });
}

/** 我的用量 GET /api/gw/usage/self */
export async function usageSelf(params?: { days?: string }, options?: RequestOptions) {
  return request<API.GwMyUsage>('/api/gw/usage/self', {
    method: 'GET',
    params: { ...params },
    ...(options || {}),
  });
}

/** 网关自检 GET /api/gw/health */
export async function gwHealth(options?: RequestOptions) {
  return request<{ allOk: boolean; checks: Record<string, { ok: boolean; detail?: string }> }>(
    '/api/gw/health',
    {
      method: 'GET',
      ...(options || {}),
    },
  );
}
