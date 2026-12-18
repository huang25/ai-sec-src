// @ts-ignore
/* eslint-disable */

/**
 * 该文件为 @umijs/openapi 插件自动生成，请勿随意修改。如需修改请通过配置 openapi.config.ts 进行定制化。
 * */

import { request, type RequestOptions } from '@/utils/request';

/** 复制文件或文件夹，支持批量 POST /api/netdisk/manage/copy */
export async function netDiskManageCopy(body: API.FileOpDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/copy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 剪切文件或文件夹，支持批量 POST /api/netdisk/manage/cut */
export async function netDiskManageCut(body: API.FileOpDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/cut', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 删除文件或文件夹 POST /api/netdisk/manage/delete */
export async function netDiskManageDelete(body: API.DeleteDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '删除成功' }),
  });
}

/** 获取在线预览链接（只读，不记录下载） GET /api/netdisk/manage/preview */
export async function netDiskManagePreview(
  params: API.NetDiskManagePreviewParams,
  options?: RequestOptions,
) {
  return request<string>('/api/netdisk/manage/preview', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 获取下载链接，不支持下载文件夹 GET /api/netdisk/manage/download */
export async function netDiskManageDownload(
  // 叠加生成的Param类型 (非body参数swagger默认没有生成对象)
  params: API.NetDiskManageDownloadParams,
  options?: RequestOptions,
) {
  return request<string>('/api/netdisk/manage/download', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 获取文件详细信息 GET /api/netdisk/manage/info */
export async function netDiskManageInfo(
  // 叠加生成的Param类型 (非body参数swagger默认没有生成对象)
  params: API.NetDiskManageInfoParams,
  options?: RequestOptions,
) {
  return request<API.SFileInfoDetail>('/api/netdisk/manage/info', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 获取上传目标目录树 GET /api/netdisk/manage/folder-tree */
export async function netDiskManageFolderTree(options?: RequestOptions) {
  return request<API.FolderTreeNode[]>('/api/netdisk/manage/folder-tree', {
    method: 'GET',
    ...(options || { showSuccessMsg: false }),
  });
}

/** 获取上传限制（单文件大小与单批数量） GET /api/netdisk/manage/limit */
export async function netDiskManageLimit(options?: RequestOptions) {
  return request<API.NetDiskManageLimitResult>('/api/netdisk/manage/limit', {
    method: 'GET',
    ...(options || { showSuccessMsg: false }),
  });
}

/** 读取文本文件内容（在线预览/编辑） GET /api/netdisk/manage/content */
export async function netDiskManageContent(
  params: API.NetDiskManageInfoParams,
  options?: RequestOptions,
) {
  return request<API.NetDiskManageContentResult>('/api/netdisk/manage/content', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || { showSuccessMsg: false }),
  });
}

/** 保存文本文件内容 PUT /api/netdisk/manage/content */
export async function netDiskManageSaveContent(
  body: API.SaveFileContentDto,
  options?: RequestOptions,
) {
  return request<void>('/api/netdisk/manage/content', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '保存成功' }),
  });
}

/** 获取文件列表 GET /api/netdisk/manage/list */
export async function netDiskManageList(
  // 叠加生成的Param类型 (非body参数swagger默认没有生成对象)
  params: API.NetDiskManageListParams,
  options?: RequestOptions,
) {
  return request<API.SFileList>('/api/netdisk/manage/list', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 获取最近上传的文件（模板中心选文件用） GET /api/netdisk/manage/recent */
export async function netDiskManageRecent(
  params: { key?: string, limit?: number },
  options?: RequestOptions,
) {
  return request<API.SFileList>('/api/netdisk/manage/recent', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 添加文件备注 POST /api/netdisk/manage/mark */
export async function netDiskManageMark(body: API.MarkFileDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/mark', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 创建文件夹，支持多级 POST /api/netdisk/manage/mkdir */
export async function netDiskManageMkdir(body: API.MKDirDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/mkdir', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || { successMsg: '创建成功' }),
  });
}

/** 重命名文件或文件夹 POST /api/netdisk/manage/rename */
export async function netDiskManageRename(body: API.RenameDto, options?: RequestOptions) {
  return request<any>('/api/netdisk/manage/rename', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

/** 上传文件到指定目录 POST /api/netdisk/manage/upload */
export async function netDiskManageUpload(
  body: { file: File },
  // 叠加生成的Param类型 (非body参数swagger默认没有生成对象)
  params: API.NetDiskManageUploadParams,
  options?: RequestOptions,
) {
  const formData = new FormData();
  formData.append('file', body.file as Blob);

  return request<API.UploadResult>('/api/netdisk/manage/upload', {
    method: 'POST',
    params: {
      ...params,
    },
    data: formData,
    requestType: 'form',
    ...(options || {}),
  });
}
