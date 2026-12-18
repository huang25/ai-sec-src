// 网盘在存储桶内的根前缀，避免与桶内其他业务对象混在一起
export const NETDISK_ROOT = 'netdisk/'
/** 团队文件全量管理，同时授予团队概览访问。 */
export const TEAM_FILE_MANAGE_PERMISSION = 'netdisk:manage:all'
// 目录分隔符
export const NETDISK_DELIMITER = '/'
export const NETDISK_LIMIT = 100
export const NETDISK_HANDLE_MAX_ITEM = 1000
export const NETDISK_COPY_SUFFIX = '的副本'
/** 单次上传批量的文件数量上限 */
export const NETDISK_UPLOAD_BATCH_MAX = 20
/** 文本文件在线编辑/预览的大小上限（byte），默认 1MB */
export const NETDISK_TEXT_EDIT_MAX_SIZE = 1024 * 1024
/** 待审核文件在存储桶内的暂存前缀，审核通过后才移动到 NETDISK_ROOT 下 */
export const NETDISK_REVIEW_PREFIX = 'netdisk-review/'
