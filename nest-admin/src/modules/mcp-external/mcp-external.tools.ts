/** 对外 MCP 端点暴露的工具描述（与内置工具 manifest 形态一致） */
export interface McpToolDescriptor {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: Record<string, unknown>
}

/** 网盘文件列表工具名 */
export const MCP_NETDISK_LIST_FILES = 'netdisk_list_files'
/** 网盘下载地址工具名 */
export const MCP_NETDISK_DOWNLOAD_URL = 'netdisk_get_download_url'

/** 业务基础数据 schema 发现工具名 */
export const MCP_BUSINESS_REFERENCE_DATA_SCHEMA = 'business_reference_data_schema'
/** 业务基础数据批量取数工具名 */
export const MCP_BUSINESS_REFERENCE_DATA_LOOKUP = 'business_reference_data_lookup_codes'
/** 业务基础数据整表读行工具名 */
export const MCP_BUSINESS_REFERENCE_DATA_ROWS = 'business_reference_data_rows'

/** 网盘工具名集合，供 tools/call 分发判断 */
export const NETDISK_TOOL_NAMES: ReadonlySet<string> = new Set([
  MCP_NETDISK_LIST_FILES,
  MCP_NETDISK_DOWNLOAD_URL,
])

/** 业务基础数据工具名集合，供 tools/call 分发判断 */
export const DATASOURCE_TOOL_NAMES: ReadonlySet<string> = new Set([
  MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
  MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
  MCP_BUSINESS_REFERENCE_DATA_ROWS,
])

/** 网盘工具清单：由 MCP 适配层实现，不依赖 pi-tools */
export const NETDISK_TOOLS: McpToolDescriptor[] = [
  {
    name: MCP_NETDISK_LIST_FILES,
    title: '列出网盘文件',
    description: `列出当前用户有权查看的网盘文件与目录，可见范围与网页端「文件中心 › 团队文件」一致（按角色文件权限过滤，待审核文件不展示）。

参数：
  - path（string，可选）：目录相对路径，默认根目录；如 "docs" 或 "docs/reports"，不要以 / 开头。
  - marker（string，可选）：分页标识，传入上一页返回的 marker 取下一页。
  - keyword（string，可选）：文件名搜索关键字；传入后忽略 path，在整个网盘范围内搜索。

返回 JSON 结构：
  { "path": string,
    "list": [{ "name": string,        // 文件或目录名
               "path": string,        // 完整相对路径，目录以 / 结尾
               "type": "file"|"dir",
               "size": number,        // 文件大小（字节），目录无此字段
               "mimeType": string,
               "putTime": string,     // ISO 时间
               "uploader": string }], // 上传人用户名
    "marker": string|null }           // 为空表示已到最后一页

使用建议：
  - 需要下载文件时，把列表项的 path 原样传给 netdisk_get_download_url。
  - marker 非空时继续传回本工具即可翻页。`,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          maxLength: 512,
          description: '目录相对路径，默认根目录，如 "docs"；不要以 / 开头',
        },
        marker: {
          type: 'string',
          maxLength: 1024,
          description: '分页标识，传上一页返回的 marker',
        },
        keyword: {
          type: 'string',
          maxLength: 100,
          description: '文件名搜索关键字，传入后忽略 path',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: MCP_NETDISK_DOWNLOAD_URL,
    title: '获取网盘文件下载地址',
    description: `获取网盘单个文件的下载地址，不支持目录。调用者必须对文件具备查看权限且文件已通过审核。

参数：
  - path（string）：文件完整相对路径，通常来自 netdisk_list_files 返回的 path，如 "docs/report.pdf"。

返回 JSON 结构：
  { "url": string,                  // 下载地址
    "path": string,
    "permanent": boolean,           // true 表示长期有效地址
    "expiresInSeconds": number|null } // 预签名地址有效期（秒），长期有效时为 null

说明：
  - permanent=false 的地址按 expiresInSeconds 失效，部署默认 12 小时。请原样使用 URL 发起 GET，过期后按 path 重新获取地址。
  - 地址本身等同于临时凭据，可能被对话记录留存，不要转发给无关人员。`,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          minLength: 1,
          maxLength: 512,
          description: '文件完整相对路径，如 "docs/report.pdf"；目录不支持',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
]

/**
 * 数据源工具清单：表头发现 + 按列批量取值 + 整表读行。
 *
 * 不依赖额外的查询契约表：技能提示词里写好「字段 → 数据源.表头」的映射，
 * 模型先用 schema 确认表头，再用 lookup_codes 按多列 AND 精确匹配；
 * 需要本地做包含/别名/模糊匹配时，用 rows 把整张字典表拉下来。
 */
export const DATASOURCE_TOOLS: McpToolDescriptor[] = [
  {
    name: MCP_BUSINESS_REFERENCE_DATA_SCHEMA,
    title: '查看业务基础数据与表头',
    description: `查看可用数据源及其表头，是 business_reference_data_lookup_codes 的前置发现工具。

参数（全部可选，可组合）：
  - sourceId（string）：数据源 id，返回该源的全部表头（含有效列标记）。
  - tags（string[]）：按数据源标签过滤，任一命中即可，最多 5 个。
  - keyword（string）：按数据源名称/描述/标签模糊搜索。
  - columnLabel（string）：表头名（支持片段），反查哪些数据源含该列，例如 "供应商编码"。
  - limit（number）：返回条数上限，默认 20，最大 50。

返回 JSON 结构：
  { "sources": [{ "id": string, "name": string, "description": string, "tags": string[],
                  "rowCount": number, "columnCount": number,
                  "deleted": boolean,
                  "activeColumnCount": number,
                  "columns": [{ "id": string, "label": string, "ord": number,
                                "active": boolean, "present": boolean }] }],
    "columnMatches": [{ "sourceId": string, "sourceName": string, "columnId": string,
                        "label": string, "active": boolean, "present": boolean }],
    "sourceCount": number,
    "truncated": boolean }

说明：
  - 只有 active=true 且 present=true 的列能参与匹配与返回；active 即页面上的「有效列」。
  - 无参调用返回全部数据源及其表头；传 sourceId / tags / keyword / columnLabel 时按条件缩小范围。`,
    inputSchema: {
      type: 'object',
      properties: {
        sourceId: {
          type: 'string',
          maxLength: 64,
          description: '数据源 id，返回该源全部表头',
        },
        tags: {
          type: 'array',
          maxItems: 5,
          items: { type: 'string', maxLength: 10 },
          description: '数据源标签，任一命中即可',
        },
        keyword: {
          type: 'string',
          maxLength: 100,
          description: '按数据源名称/描述/标签模糊搜索',
        },
        columnLabel: {
          type: 'string',
          maxLength: 120,
          description: '表头名或片段，反查哪些数据源含该列',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 20,
          description: '返回条数上限',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: MCP_BUSINESS_REFERENCE_DATA_LOOKUP,
    title: '批量查询数据源编码',
    description: `按「数据源 + 多列精确匹配」批量查行，返回命中的行与全部有效列，用于把业务字段映射成编码。

参数：
  - requests（array，1..20）：批量查询列表，每项：
      - source（string，可选）：数据源名称，如 "供应商信息"；与 sourceId 二选一。
      - sourceId（string，可选）：数据源 id；同时提供时优先使用。
      - matches（array，1..5）：匹配条件，列之间为 AND：
          - column（string，可选）：表头名，如 "供应商名称"；与 columnId 二选一。
          - columnId（string，可选）：列 id（来自 business_reference_data_schema），最稳定。
          - value（string）：匹配值。
          - normalize（"text"|"digits"|"int"|"spec"，可选）：默认 text（全角转半角、去空白、大写）；
            编码类可用 digits / spec 忽略分隔符与乘号差异；跨表数字编码（如 0206 与 206）用 int（只留数字+去前导零）。
          - match（"exact"|"contains"|"contained_in"，可选）：默认 exact。
            contains：列值包含匹配值（如「盐酸二甲双胍缓释片(Ⅲ)」包含「盐酸二甲双胍缓释片」）；
            contained_in：列值被匹配值包含（如「阿莫西林」包含于「阿莫西林胶囊」）。
            包含匹配先按 normalize 归一化两侧，空单元格不参与；返回候选按命中列值长度降序（越长越具体）。

匹配规则：
  - 只查当前表中未删除的行；只用有效列（active 且 present）匹配。
  - 所有 matches 同时命中的行才算命中（AND）。
  - 同一表头对应多列时返回 error，请改用 columnId 指定。
  - 命中多行返回 ambiguous，只返回前 5 个候选；请补充匹配列后重试。
  - 包含匹配适合字典值比入参更短的表（品名码「类别名称」、医保「药品名称」、分类「类别名称」），
    避免整表取回；需要自己再排序时，candidates 已按长度从长到短给出。

返回 JSON 结构：
  { "items": [{ "source": string,                       // 请求里的源名称/id
                "sourceId": string|null,
                "status": "matched"|"ambiguous"|"not_found"|"error",
                "matches": [{ "column": string, "columnId": string,
                              "value": string, "normalize": string }],
                "candidates": [{ "rowId": string,
                                 "values": { [label: string]: string } }],
                "truncated": boolean,                   // 候选超过 5 行
                "message": string }],
    "count": number,
    "summary": { "matched": number, "ambiguous": number, "not_found": number, "error": number } }

使用建议：
  - 一份单据的多个字段请合并成一次调用（多个 requests），不要按字段逐个调用。
  - status=matched 时取 candidates[0].values（键为表头名）。
  - ambiguous / not_found 时补充匹配列或修正匹配值，不要凭空编造编码。`,
    inputSchema: {
      type: 'object',
      properties: {
        requests: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              source: {
                type: 'string',
                maxLength: 100,
                description: '数据源名称，如 "供应商信息"',
              },
              sourceId: {
                type: 'string',
                maxLength: 64,
                description: '数据源 id，优先于 source',
              },
              matches: {
                type: 'array',
                minItems: 1,
                maxItems: 5,
                items: {
                  type: 'object',
                  properties: {
                    column: {
                      type: 'string',
                      maxLength: 120,
                      description: '表头名，如 "供应商名称"；与 columnId 二选一',
                    },
                    columnId: {
                      type: 'string',
                      maxLength: 64,
                      description: '列 id（来自 business_reference_data_schema），最稳定',
                    },
                    value: {
                      type: 'string',
                      maxLength: 2000,
                      description: '匹配值，按字符串传',
                    },
                    normalize: {
                      type: 'string',
                      enum: ['text', 'digits', 'int', 'spec'],
                      description: '归一化模式，默认 text',
                    },
                    match: {
                      type: 'string',
                      enum: ['exact', 'contains', 'contained_in'],
                      description: '匹配方式，默认 exact；contains=列值包含匹配值，contained_in=列值被匹配值包含',
                    },
                  },
                  required: ['value'],
                  additionalProperties: false,
                },
              },
            },
            required: ['matches'],
            additionalProperties: false,
          },
        },
      },
      required: ['requests'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: MCP_BUSINESS_REFERENCE_DATA_ROWS,
    title: '读取数据源整表',
    description: `按数据源读取整表行（可只取部分列、可过滤、可分页），用于在本地做包含匹配、别名匹配与模糊收敛等 lookup_codes 覆盖不了的逻辑。

参数（source 与 sourceId 二选一，至少提供一个）：
  - source（string）：数据源名称，如 "品名码"；与 sourceId 二选一。
  - sourceId（string）：数据源 id；同时提供时优先使用。
  - columns（string[]）：只返回这些表头（支持别名），最多 60 个；不传返回全部有效列。
  - filters（array，最多 5 个）：过滤条件，列之间为 AND，每项：
      - column（string）/ columnId（string）：二选一，columnId 取自 business_reference_data_schema。
      - value（string）：匹配值。
      - normalize（"text"|"digits"|"int"|"spec"，可选）：默认 text。
  - limit（number）：单页行数，默认 1000，最大 5000。
  - offset（number）：从第几行开始，默认 0；配合 truncated 翻页。

返回 JSON 结构：
  { "source": string, "sourceId": string,
    "columns": [{ "id": string, "label": string }],
    "rows": [{ "rowId": string, "values": { [label: string]: string } }],
    "count": number,                    // 本页返回行数
    "offset": number, "limit": number,
    "truncated": boolean }              // true 表示还有下一页，用 offset+count 继续取

说明：
  - 只读当前表中未删除的行，只用有效列（active 且 present），口径与 lookup_codes 一致。
  - values 的键是表头名，与 lookup_codes 的 candidates[].values 同形。
  - 单表上限 5000 行/页，字典表通常一次取完；更大的表请用 filters 缩小范围。`,
    inputSchema: {
      type: 'object',
      properties: {
        source: {
          type: 'string',
          maxLength: 100,
          description: '数据源名称，如 "品名码"',
        },
        sourceId: {
          type: 'string',
          maxLength: 64,
          description: '数据源 id，优先于 source',
        },
        columns: {
          type: 'array',
          maxItems: 60,
          items: { type: 'string', maxLength: 120 },
          description: '只返回这些表头（支持别名）；不传返回全部有效列',
        },
        filters: {
          type: 'array',
          maxItems: 5,
          items: {
            type: 'object',
            properties: {
              column: {
                type: 'string',
                maxLength: 120,
                description: '表头名；与 columnId 二选一',
              },
              columnId: {
                type: 'string',
                maxLength: 64,
                description: '列 id（来自 business_reference_data_schema）',
              },
              value: {
                type: 'string',
                maxLength: 2000,
                description: '匹配值，按字符串传',
              },
              normalize: {
                type: 'string',
                enum: ['text', 'digits', 'int', 'spec'],
                description: '归一化模式，默认 text',
              },
            },
            required: ['value'],
            additionalProperties: false,
          },
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          default: 1000,
          description: '单页行数上限',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          default: 0,
          description: '翻页起点，默认 0',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
]
