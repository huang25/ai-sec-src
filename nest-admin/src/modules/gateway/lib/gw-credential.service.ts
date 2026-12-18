import type { NewapiUserCredential } from './newapi-client.service'

import { createHmac } from 'node:crypto'
import { Injectable } from '@nestjs/common'

import { ConfigService } from '@nestjs/config'

import { ConfigKeyPaths, IGatewayConfig } from '~/config'

/**
 * 模型账户凭证服务（详设决策 1/7）
 *
 * 平台用户 → new-api 模型账户一对一映射：
 * - 用户名固定 plat-{平台用户id}
 * - 密码确定性派生（HMAC(NEWAPI_USER_PASSWORD_SECRET, id)）：建户（超管 API 携带）与
 *   代登录（以账户身份管理其 token）共用同一口令，平台不落库、不回显。
 */
@Injectable()
export class GwCredentialService {
  constructor(
    private readonly configService: ConfigService<ConfigKeyPaths>,
  ) {}

  private get secret(): string {
    return this.configService.get<IGatewayConfig>('gateway')!.userPasswordSecret
  }

  /** new-api 模型账户用户名（决策 1：plat-{平台用户id}） */
  newapiUsernameOf(platformUserId: number): string {
    return `plat-${platformUserId}`
  }

  /** 模型账户密码（确定性派生，hex 32 位） */
  passwordOf(platformUserId: number): string {
    return createHmac('sha256', this.secret)
      .update(`newapi-user:${platformUserId}`)
      .digest('hex')
      .slice(0, 32)
  }

  /** 组装模型账户代登录凭证（token 自服务用） */
  credentialOf(platformUserId: number): NewapiUserCredential {
    return {
      username: this.newapiUsernameOf(platformUserId),
      password: this.passwordOf(platformUserId),
    }
  }
}
