import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'

import { GwConvergeService } from '../key/gw-converge.service'

import { GwAccountService } from './account.service'

/**
 * 平台用户事件联动（详设决策 1 / I3，进程内事件实现）
 *
 * UserService 发射 `user.*` 事件 → 本监听器同步模型账户：
 * - user.created / user.registered → Q1 同步建户 + 尝试下发默认 Key（K2 前置，无授权时静默跳过）
 * - user.disabled / user.enabled   → I3 账户启停联动
 * - user.deleted                   → new-api 账户清理（含其 Key）
 *
 * 事件失败不影响平台事务（监听器内捕获），由对账任务与收敛任务兑底。
 */
export const UserEvents = {
  created: 'user.created',
  registered: 'user.registered',
  disabled: 'user.disabled',
  enabled: 'user.enabled',
  deleted: 'user.deleted',
} as const

@Injectable()
export class GwUserEventListener {
  private readonly logger = new Logger(GwUserEventListener.name)

  constructor(
    private readonly accountService: GwAccountService,
    private readonly convergeService: GwConvergeService,
  ) {}

  /** Q1：平台用户创建 → 同步建户 + 尝试下发默认 Key */
  @OnEvent(UserEvents.created, { async: true, promisify: true })
  @OnEvent(UserEvents.registered, { async: true, promisify: true })
  async onUserCreated(user: { id: number, username: string, nickname?: string }) {
    try {
      await this.accountService.ensureAccount(user)
      this.logger.log(`模型账户已同步创建：plat-${user.id}`)
    }
    catch (e: any) {
      // 建户失败：落 failed 台账（Q2 可重试 + 对账兑底），不阻断平台用户创建
      await this.accountService.markFailed(user.id, e.message).catch(() => {})
      this.logger.error(`模型账户创建失败（可重试）：plat-${user.id} - ${e.message}`)
      return
    }

    // 开户即发默认 Key：新用户通常尚无模型授权 → ensureDefaultKey 静默跳过，
    // 授权下发后由收敛任务（grant-converge）自动补发；这里只覆盖「先授权后建用户」场景
    try {
      await this.convergeService.ensureDefaultKey(user.id)
    }
    catch (e: any) {
      this.logger.warn(`默认密钥下发失败（由收敛任务重试）：user=${user.id} - ${e.message}`)
    }
  }

  /** I3：平台用户停用 → 账户禁用 */
  @OnEvent(UserEvents.disabled, { async: true, promisify: true })
  async onUserDisabled(userId: number) {
    try {
      await this.accountService.setUserEnabled(userId, false)
    }
    catch (e: any) {
      this.logger.error(`模型账户禁用联动失败：user=${userId} - ${e.message}`)
    }
  }

  /** I3：平台用户启用 → 账户启用 */
  @OnEvent(UserEvents.enabled, { async: true, promisify: true })
  async onUserEnabled(userId: number) {
    try {
      await this.accountService.setUserEnabled(userId, true)
    }
    catch (e: any) {
      this.logger.error(`模型账户启用联动失败：user=${userId} - ${e.message}`)
    }
  }

  /** 平台用户删除 → new-api 账户清理（含其 Key） */
  @OnEvent(UserEvents.deleted, { async: true, promisify: true })
  async onUserDeleted(userId: number) {
    try {
      await this.accountService.onUserDeleted(userId)
    }
    catch (e: any) {
      this.logger.error(`模型账户删除联动失败：user=${userId} - ${e.message}`)
    }
  }
}
