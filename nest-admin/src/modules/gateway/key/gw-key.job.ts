import { Injectable, Logger } from '@nestjs/common'

import { GwConvergeService } from '~/modules/gateway/key/gw-converge.service'
import { GwKeyService } from '~/modules/gateway/key/key.service'
import { Mission } from '~/modules/tasks/mission.decorator'

/**
 * Key 相关定时任务（详设 7：定时任务与监控）
 *
 * 经系统任务框架（Bull 队列）调度，service 需为 Service.method 格式；
 * 任务记录由 sys_task 表管理（可在线启停），此处仅承载逻辑。
 * 建议调度（deploy/sql/gateway_key.sql 内 seed）：
 *   - converge：      每 30s（授权变更 → 写回 Token model_limits 的 SLA）
 *   - statusSync：    每 5min（台账状态快照对齐 + 撤销残留重删 + 孤儿 token 补台账）
 *   - convergeFull：  每小时（全量兜底：Redis 丢队列/漏事件的自愈）
 */
@Injectable()
@Mission()
export class GwKeyJob {
  private readonly logger = new Logger(GwKeyJob.name)

  constructor(
    private readonly convergeService: GwConvergeService,
    private readonly keyService: GwKeyService,
  ) {}

  /** grant-converge：处理待收敛用户队列（M11） */
  async converge(): Promise<void> {
    const stats = await this.convergeService.drain()
    if (stats.users > 0 || stats.failed > 0)
      this.logger.log(`grant-converge: ${JSON.stringify(stats)}`)
  }

  /** key-status-sync：台账与 new-api tokens 状态对齐 */
  async statusSync(): Promise<void> {
    const stats = await this.keyService.syncAll()
    if (stats.checked > 0 || stats.updated > 0 || stats.orphans > 0)
      this.logger.log(`key-status-sync: ${JSON.stringify(stats)}`)
  }

  /** converge-full：全部持 Key 用户重新入队（对账兜底） */
  async convergeFull(): Promise<void> {
    const enqueued = await this.convergeService.enqueueAllActive()
    if (enqueued > 0)
      this.logger.log(`converge-full: enqueued ${enqueued} users`)
  }
}
