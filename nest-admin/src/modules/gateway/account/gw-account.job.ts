import { Injectable, Logger } from '@nestjs/common'

import { GwAccountService } from '~/modules/gateway/account/account.service'
import { Mission } from '~/modules/tasks/mission.decorator'

/**
 * 模型网关定时任务（详设 7：定时任务与监控）
 *
 * 经系统任务框架（Bull 队列）调度，方法名即任务 service 标识；
 * 任务记录由 sys_task 表管理（可在线启停），此处仅承载逻辑。
 */
@Injectable()
@Mission()
export class GwAccountJob {
  private readonly logger = new Logger(GwAccountJob.name)

  constructor(
    private readonly accountService: GwAccountService,
  ) {}

  /**
   * account-reconcile 账户对账（建议每小时）
   * 孤儿台账：平台用户已不存在的映射 → 直接清理
   * F10：映射漂移（new-api 侧被外部删除）→ 置 failed 告警
   * F11：建户中断 → 孤户自动补映射续跑
   */
  async reconcile(): Promise<void> {
    const stats = await this.accountService.reconcile()
    this.logger.log(`account-reconcile done: ${JSON.stringify(stats)}`)
  }
}
