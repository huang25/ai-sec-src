// @ts-ignore
/* eslint-disable */

/**
 * 文件审核：本人记录与审核管理接口
 * */

import { request, type RequestOptions } from '@/utils/request';

/** 仅按审核记录授权的只读预览，接口不接受对象路径。 */
export async function netDiskReviewPreview(id: number, options?: RequestOptions) {
  return request<{ url: string; size: number }>(`/api/netdisk/review/${id}/preview`, {
    method: 'GET',
    showSuccessMsg: false,
    ...(options || {}),
  });
}

/** 分页获取文件审核记录 GET /api/netdisk/review/list */
export async function netDiskReviewList(
  params: API.ReviewListParams,
  options?: RequestOptions,
) {
  return request<API.ReviewListResult>('/api/netdisk/review/list', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 获取待审核文件数量 GET /api/netdisk/review/pending-count */
export async function netDiskReviewPendingCount(options?: RequestOptions) {
  return request<{ count: number }>('/api/netdisk/review/pending-count', {
    method: 'GET',
    ...(options || { showSuccessMsg: false }),
  });
}

/** 审核通过，文件进入团队文件 POST /api/netdisk/review/approve */
export async function netDiskReviewApprove(
  body: API.ReviewApproveDto,
  options?: RequestOptions,
) {
  return request<void>('/api/netdisk/review/approve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '已通过审核' }),
  });
}

/** 驳回审核，删除暂存文件 POST /api/netdisk/review/reject */
export async function netDiskReviewReject(
  body: API.ReviewRejectDto,
  options?: RequestOptions,
) {
  return request<void>('/api/netdisk/review/reject', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '已驳回' }),
  });
}
