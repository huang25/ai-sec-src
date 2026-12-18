// @ts-ignore
/* eslint-disable */

/**
 * 该文件为 @umijs/openapi 插件自动生成，请勿随意修改。如需修改请通过配置 openapi.config.ts 进行定制化。
 * */

import { request, type RequestOptions } from '@/utils/request';

/** 获取文件或文件夹已配置的角色权限 GET /api/netdisk/permission */
export async function netDiskPermissionGet(
  // 叠加生成的Param类型 (非body参数swagger默认没有生成对象)
  params: API.NetDiskPermissionGetParams,
  options?: RequestOptions,
) {
  return request<API.FilePermissionItem[]>('/api/netdisk/permission', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 批量获取当前用户对路径的有效权限 POST /api/netdisk/permission/effective */
export async function netDiskPermissionEffective(
  body: API.EffectivePermissionQueryDto,
  options?: RequestOptions,
) {
  return request<API.EffectivePermissionItem[]>('/api/netdisk/permission/effective', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { showSuccessMsg: false }),
  });
}

/** 批量获取文件或文件夹的角色权限 POST /api/netdisk/permission/batch/query */
export async function netDiskPermissionBatchGet(
  body: API.BatchQueryFilePermissionDto,
  options?: RequestOptions,
) {
  return request<API.FilePermissionGroup[]>('/api/netdisk/permission/batch/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { showSuccessMsg: false }),
  });
}

/** 保存文件或文件夹的角色权限 POST /api/netdisk/permission */
export async function netDiskPermissionSave(
  body: API.SaveFilePermissionDto,
  options?: RequestOptions,
) {
  return request<any>('/api/netdisk/permission', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '保存成功' }),
  });
}

/** 批量保存文件或文件夹的角色权限 POST /api/netdisk/permission/batch */
export async function netDiskPermissionSaveBatch(
  body: API.BatchSaveFilePermissionDto,
  options?: RequestOptions,
) {
  return request<any>('/api/netdisk/permission/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '批量授权成功' }),
  });
}
