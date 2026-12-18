import { ConfigType, registerAs } from '@nestjs/config'

import { env, envNumber } from '~/global/env'

export const gatewayRegToken = 'gateway'
/** 兼容保留：荣磊版 gateway.config 的 regToken 命名（gwRegToken），别处如有引用不破坏 */
export const gwRegToken = gatewayRegToken

/**
 * 解析内部服务间调用令牌表
 * 形如：{"b-user":"xxx","c-mcp":"yyy"}，每个调用方独立密钥（B-R-90）
 */
function parseServiceTokens(raw: string): Record<string, string> {
  if (!raw)
    return {}

  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed)
          .filter(([caller, token]) => !!caller && typeof token === 'string' && !!token)
          .map(([caller, token]) => [caller, token as string]),
      )
    }
  }
  catch {
    // 配置格式错误时按未配置处理，调用方一律拒绝
  }

  return {}
}

/**
 * 模型网关模块配置（详设 V0.2 第 7 节 + 内部服务鉴权 B-R-90）
 *
 * 架构约定（确认后的落地版）：
 * - new-api = 网关引擎：nest 以超管账密登录换 access_token，用户/渠道/模型等一对一经管理 API 同步
 * - 平台业务表（gw_*）放 nest_admin 库（主数据源）
 * - 明文 Key 以归属模型账户身份经 POST /api/token/{id}/key 一次性取回（无库直写、无缓存协同）
 */
export const GatewayConfig = registerAs(gatewayRegToken, () => ({
  /** new-api 管理 API（/api/*）——channel/model/account/conversation-log（荣磊版）读取 */
  newapi: {
    baseUrl: env('NEWAPI_ADMIN_BASE_URL', 'http://127.0.0.1:3010'),
    /** 超管账号（自动登录换 access_token，401 自动续期） */
    adminUsername: env('NEWAPI_ADMIN_USERNAME'),
    adminPassword: env('NEWAPI_ADMIN_PASSWORD'),
    /** 管理 API 超时 ms */
    timeout: envNumber('NEWAPI_TIMEOUT', 10000),
  },
  /**
   * new-api 数据库只读直连（数据概览统计专用，详设 10.2 方案 A）。
   * 与 nest_admin 同实例不同库：默认回落主库连接参数，仅库名固定 newapi；
   * 只读会话 + 语句白名单双保险，禁止任何写操作。
   */
  newapiDb: {
    host: env('NEWAPI_DB_HOST', env('DB_HOST', '127.0.0.1')),
    port: envNumber('NEWAPI_DB_PORT', envNumber('DB_PORT', 5432)),
    database: env('NEWAPI_DB_DATABASE', 'newapi'),
    username: env('NEWAPI_DB_USERNAME', env('DB_USERNAME')),
    password: env('NEWAPI_DB_PASSWORD', env('DB_PASSWORD')),
  },
  /** 模型账户（plat-{平台用户id}）密码派生密钥：建户与代登录共用，不落库 */
  userPasswordSecret: env('NEWAPI_USER_PASSWORD_SECRET', 'gw-user-pwd-secret-dev-change-me'),
  /**
   * 新用户初始额度（quota 原始整数，500000 = 1 USD）。
   * 创建平台用户时随建户一次性发放；仅在真正新建账户时发放（幂等）。
   */
  userInitialQuota: envNumber('NEWAPI_USER_INITIAL_QUOTA', 500000),
  /** 每用户 Key 上限（K2） */
  keyMaxPerUser: envNumber('KEY_MAX_PER_USER', 20),
  /** 客户端接入 Base URL（K9 接入信息展示） */
  gatewayPublicBaseUrl: env('GATEWAY_PUBLIC_BASE_URL'),
  /** 内部服务调用令牌：{ caller: token }——内部接口鉴权（B-R-90） */
  serviceTokens: parseServiceTokens(env('GW_SERVICE_TOKENS')),
}))

export type IGatewayConfig = ConfigType<typeof GatewayConfig>
