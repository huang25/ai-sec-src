import { timingSafeEqual } from 'node:crypto'
import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { FastifyRequest } from 'fastify'
import { ConfigKeyPaths, IGatewayConfig } from '~/config'

@Injectable()
export class PiRuntimeGuard implements CanActivate {
  constructor(private readonly config: ConfigService<ConfigKeyPaths>) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const caller = request.headers['x-service-caller']
    const token = request.headers['x-service-token']
    const expected = this.config.get<IGatewayConfig>('gateway')?.serviceTokens?.['pi-runtime']
    if (caller !== 'pi-runtime')
      throw new ForbiddenException('该接口仅允许 pi-runtime 服务身份访问')
    if (!expected || typeof token !== 'string' || Buffer.byteLength(token) !== Buffer.byteLength(expected)
      || !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      throw new UnauthorizedException('pi-runtime 服务令牌不合法')
    }
    return true
  }
}
