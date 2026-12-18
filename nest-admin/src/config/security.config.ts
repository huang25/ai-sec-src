import { ConfigType, registerAs } from '@nestjs/config'

import { env, envNumber } from '~/global/env'

export const securityRegToken = 'security'

export const SecurityConfig = registerAs(securityRegToken, () => ({
  jwtSecret: env('JWT_SECRET'),
  jwtExprire: envNumber('JWT_EXPIRE'),
  refreshSecret: env('REFRESH_TOKEN_SECRET'),
  refreshExpire: envNumber('REFRESH_TOKEN_EXPIRE'),
  /** 内部服务间认证密钥（用于业务执行服务上报事件，需求 B-AC-15） */
  internalServiceToken: env('INTERNAL_SERVICE_TOKEN', 'internal-service-token-dev-change-me'),
}))

export type ISecurityConfig = ConfigType<typeof SecurityConfig>
