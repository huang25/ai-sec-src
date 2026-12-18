// @ts-ignore
/* eslint-disable */

/**
 * 该文件为 @umijs/openapi 插件自动生成，请勿随意修改。如需修改请通过配置 openapi.config.ts 进行定制化。
 * */

import { request, type RequestOptions } from '@/utils/request';

/** 获取网盘空间数据统计 GET /api/netdisk/overview/desc */
export async function netDiskOverviewSpace(options?: RequestOptions) {
  return request<API.OverviewSpaceInfo>('/api/netdisk/overview/desc', {
    method: 'GET',
    ...(options || {}),
  });
}

/** 所选日期浏览/上传/下载汇总 GET /api/netdisk/overview/behavior */
export async function netDiskOverviewBehavior(
  params: { start?: string; end?: string },
  options?: RequestOptions,
) {
  return request<API.ViewBehaviorInfo>('/api/netdisk/overview/behavior', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 浏览趋势（按天） GET /api/netdisk/overview/view-trend */
export async function netDiskOverviewViewTrend(
  params: { start?: string; end?: string },
  options?: RequestOptions,
) {
  return request<API.ViewTrendResult>('/api/netdisk/overview/view-trend', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 文件访问排行 GET /api/netdisk/overview/file-ranking */
export async function netDiskOverviewFileRanking(
  params: { start?: string; end?: string; limit?: number },
  options?: RequestOptions,
) {
  return request<API.FileRankingItem[]>('/api/netdisk/overview/file-ranking', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 成员使用统计 GET /api/netdisk/overview/member-stats */
export async function netDiskOverviewMemberStats(
  params: API.StatQueryParams,
  options?: RequestOptions,
) {
  return request<API.MemberStatResult>('/api/netdisk/overview/member-stats', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 文件类型统计 GET /api/netdisk/overview/type-stats */
export async function netDiskOverviewTypeStats(
  params: API.StatQueryParams,
  options?: RequestOptions,
) {
  return request<API.TypeStatResult>('/api/netdisk/overview/type-stats', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 全团队文件操作记录；不要求系统操作日志权限 GET /api/netdisk/overview/operations */
export async function netDiskOverviewOperations(
  params: API.StatQueryParams,
  options?: RequestOptions,
) {
  return request<{
    items?: Pick<API.OperationLogInfo, 'id' | 'createdAt' | 'operatorName' | 'action' | 'targetName'>[];
    meta?: { totalItems?: number };
  }>('/api/netdisk/overview/operations', {
    method: 'GET',
    params: { ...params },
    ...(options || { showSuccessMsg: false }),
  });
}
