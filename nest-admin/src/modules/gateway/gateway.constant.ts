/**
 * 模型网关模块常量（详设 V0.2）
 */

/** new-api tokens 状态：1 启用 / 2 禁用 / 3 过期 / 4 耗尽 */
export const NewapiTokenStatus = {
  ENABLED: 1,
  DISABLED: 2,
  EXPIRED: 3,
  EXHAUSTED: 4,
} as const

/** new-api 用户状态：1 启用 / 2 禁用 */
export const NewapiUserStatus = {
  ENABLED: 1,
  DISABLED: 2,
} as const

/** 模型账户统一分组（决策 4：访问控制交给 Token model_limits） */
export const GW_DEFAULT_GROUP = 'default'

/** 模型账户 display_name 前缀（建户标识） */
export const GW_ACCOUNT_REMARK = 'platform-managed'

/** new-api 管理端点（4.4 出向调用清单） */
export const NewapiEndpoint = {
  /** 同步建户/检索/详情/启停 */
  userCreate: '/api/user/',
  userSearch: '/api/user/search',
  userDetail: (id: number | string) => `/api/user/${id}`,
  userManage: '/api/user/manage',
  /** 渠道 */
  channelList: '/api/channel/',
  channelDetail: (id: number | string) => `/api/channel/${id}`,
  channelCreate: '/api/channel/',
  channelUpdate: '/api/channel/',
  channelDelete: (id: number | string) => `/api/channel/${id}`,
  channelTest: (id: number | string) => `/api/channel/test/${id}`,
  channelTestBatch: '/api/channel/test',
  /** 专用启停接口（表单 GET 抉实，比全量 PUT 更轻） */
  channelStatus: (id: number | string) => `/api/channel/${id}/status`,
  /** 计价 */
  pricing: '/api/pricing',
  optionModelPricing: '/api/option/model_pricing',
  /** token（以模型账户身份调用） */
  tokenList: '/api/token/',
  tokenCreate: '/api/token/',
  tokenUpdate: '/api/token/',
  tokenDelete: (id: number | string) => `/api/token/${id}`,
  /** 按 id 取回明文 key（一次性回显用） */
  tokenKey: (id: number | string) => `/api/token/${id}/key`,
  /** 日志/用量（转调查询） */
  logSearch: '/api/log/search',
  logStat: '/api/log/stat',
  logDetail: (id: number | string) => `/api/log/${id}`,
  dataDashboard: '/api/data/',
  dataUser: (id: number | string) => `/api/data/${id}`,
  /** 探活 */
  status: '/api/status',
  userSelf: '/api/user/self',
} as const
