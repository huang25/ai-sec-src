import { timingSafeEqual } from 'node:crypto'

import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { FastifyRequest } from 'fastify'

import { ConfigKeyPaths, IGatewayConfig } from '~/config'

/**
 * 基础数据表内部接口鉴权：X-Service-Caller + X-Service-Token。
 *
 * 与 pi-runtime 一致，每个调用方独立密钥（GW_SERVICE_TOKENS），
 * 未登记的 caller 一律拒绝，避免共用一把钥匙互相冒充。
 */
@Injectable()
export class BusinessReferenceDataInternalGuard implements CanActivate {
  constructor(private readonly config: ConfigService<ConfigKeyPaths>) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const caller = request.headers['x-service-caller']
    const token = request.headers['x-service-token']
    const tokens = this.config.get<IGatewayConfig>('gateway')?.serviceTokens ?? {}
    const expected = typeof caller === 'string' ? tokens[caller] : undefined

    if (!expected)
      throw new ForbiddenException('调用方未登记，请在 GW_SERVICE_TOKENS 中配置')

    if (typeof token !== 'string'
      || Buffer.byteLength(token) !== Buffer.byteLength(expected)
      || !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      throw new UnauthorizedException('服务令牌无效')
    }
    return true
  }
}
