import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common'
import { FastifyRequest } from 'fastify'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ISecurityConfig, SecurityConfig } from '~/config'
import { ErrorEnum } from '~/constants/error-code.constant'

/**
 * 内部服务间认证 Guard（需求 B-AC-15）
 *
 * 用于业务执行服务（pi 工作流）上报操作日志事件等内部接口。
 * 通过预共享密钥校验请求头 X-Internal-Token，无有效密钥的请求返回 401。
 */
@Injectable()
export class InternalServiceGuard implements CanActivate {
  constructor(
    @Inject(SecurityConfig.KEY) private securityConfig: ISecurityConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const token = request.headers['x-internal-token'] as string

    if (!token || token !== this.securityConfig.internalServiceToken)
      throw new BusinessException(ErrorEnum.INVALID_LOGIN)

    return true
  }
}
