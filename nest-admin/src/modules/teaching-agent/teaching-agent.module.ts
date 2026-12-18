import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { PiRunEntity } from '~/modules/pi-workflows/pi-run.entity'
import { PiWorkflowModule } from '~/modules/pi-workflows/pi-workflow.module'
import { MenuModule } from '~/modules/system/menu/menu.module'
import { UserModule } from '~/modules/user/user.module'

import { TeachingAgentController } from './teaching-agent.controller'
import { TeachingAgentService } from './teaching-agent.service'
import { TeachingOperationLogEntity } from './teaching-operation-log.entity'
import { TeachingRuleEntity } from './teaching-rule.entity'
import { TeachingTaskEntity } from './teaching-task.entity'

/**
 * AI课程评测智能体（智能体应用第二个场景）。
 *
 * 依赖说明：PiWorkflowModule 提供 PiWorkflowService（提交运行）与
 * PiResourceService（资源登记）；MinioService 由全局 MinioModule 提供。
 * SSE 过程流复用 pi-workflows 的 runs/:id/stream 端点，前端按 runId 直连。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([TeachingTaskEntity, TeachingRuleEntity, TeachingOperationLogEntity, PiRunEntity]),
    PiWorkflowModule,
    UserModule,
    MenuModule,
  ],
  controllers: [TeachingAgentController],
  providers: [TeachingAgentService],
  exports: [TeachingAgentService],
})
export class TeachingAgentModule {}
