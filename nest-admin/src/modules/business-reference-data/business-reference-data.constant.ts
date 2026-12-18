/** 业务基础数据模块常量与权限码 */

import { definePermission } from '~/modules/auth/decorators/permission.decorator'

/**
 * 权限码：`system:business-reference-data:<action>`。
 *
 * list 为页面权限（历史菜单 seed 已存在），其余为按钮级权限，
 * 由 deploy/sql/business-reference-data-permissions.sql 幂等写入 sys_menu(type=2)。
 * read 只控制对外 MCP 查询工具（business_reference_data_schema / business_reference_data_lookup_codes），
 * 不绑定页面按钮；菜单 id 由历史 seed 写入。
 */
export const businessReferenceDataPermissions = definePermission('system:business-reference-data', [
  'list',
  'read',
  'import',
  'update',
  'delete',
  'export',
] as const)

/** 数据库与 CSV 流的导出截止时间。HTTP 为取消查询、释放连接及错误响应预留时间。 */
export const EXPORT_TIMEOUT_MS = 30_000
export const EXPORT_HTTP_TIMEOUT_MS = EXPORT_TIMEOUT_MS + 5_000

/** 单文件上限，与前端上传前校验保持一致 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024

/** 单表行数上限：防止异常大表拖垮导入（与文件大小上限相互独立；挂网目录约 3.2 万行） */
export const MAX_ROWS = 50000

/** 单表列数上限 */
export const MAX_COLUMNS = 200

/** 单元格最大长度（超出截断并回执告警） */
export const MAX_CELL_LENGTH = 2000

/**
 * 表头（列名）最大长度：超出按前 N 字截断入库并回执告警，不阻断导入。
 * 模板常把「可取值」说明写进表头（实测某模板单列 157 字），阻断会让整份模板无法导入。
 */
export const MAX_HEADER_LENGTH = 120

/** 标签数量与单个标签长度上限 */
export const MAX_TAGS = 8
export const MAX_TAG_LENGTH = 10

/**
 * 行来源（写入 business_reference_data_row.origin，用于溯源与重导入时的"带入"判断）：
 * - file 来自整表导入（首次 / 重新导入）
 * - append 来自追加文件
 * - manual 手工补录
 * 后两者属于增量数据：重导入时会按用户选择决定是否保留到当前表。
 */
export const ROW_ORIGIN = { FILE: 'file', APPEND: 'append', MANUAL: 'manual' } as const
export type RowOrigin = typeof ROW_ORIGIN[keyof typeof ROW_ORIGIN]

/** 导入接口返回的操作类型。 */
export const IMPORT_MODE = {
  CREATE: 'create',
  REIMPORT: 'reimport',
} as const
export type ImportMode = typeof IMPORT_MODE[keyof typeof IMPORT_MODE]

/** 导入锁超时时间（分钟）：超过视为上次导入已中断，可重新获取 */
export const IMPORT_LOCK_MINUTES = 10

/** 变更日志动作 */
export const CHANGE_ACTION = {
  SOURCE_CREATE: 'source.create',
  SOURCE_UPDATE: 'source.update',
  SOURCE_DELETE: 'source.delete',
  SOURCE_RESTORE: 'source.restore',
  IMPORT: 'source.import',
  REIMPORT: 'source.reimport',
  APPEND: 'source.append',
  COLUMN_UPDATE: 'column.update',
  ROW_INSERT: 'row.insert',
  ROW_UPDATE: 'row.update',
  ROW_DELETE: 'row.delete',
  ROW_RESTORE: 'row.restore',
} as const
