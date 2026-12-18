import { BullModule } from '@nestjs/bull'
import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ConfigKeyPaths, IRedisConfig } from '~/config'
import { env } from '~/global/env'
import { GwModelEntity } from '~/modules/gateway/entities/gw-model.entity'
import { GatewayModule } from '~/modules/gateway/gateway.module'
import { NetdiskModule } from '~/modules/netdisk/netdisk.module'
import { PiCatalogModule } from '~/modules/pi-catalog/pi-catalog.module'
import { MenuModule } from '~/modules/system/menu/menu.module'
import { UserModule } from '~/modules/user/user.module'
import { PiArtifactHttpPolicy } from './pi-artifact-http-policy'
import { PiModelPolicyService } from './pi-model-policy.service'
import { PiResourceEntity } from './pi-resource.entity'
import { PiResourceService } from './pi-resource.service'
import { PiRunEventEntity } from './pi-run-event.entity'
import { PiRunEntity } from './pi-run.entity'
import { PiRuntimeGuard } from './pi-runtime.guard'
import { PiScopeService } from './pi-scope.service'
import { PiStreamGuard } from './pi-stream.guard'
import { PiToolProxyService } from './pi-tool-proxy.service'
import { PiWorkflowController } from './pi-workflow.controller'
import { PiWorkflowEntity } from './pi-workflow.entity'
import { PI_RUN_QUEUE, PiWorkflowService } from './pi-workflow.service'

@Module({
  imports: [
    TypeOrmModule.forFeature([PiWorkflowEntity, PiRunEntity, PiRunEventEntity, PiResourceEntity, GwModelEntity]),
    BullModule.registerQueueAsync({
      name: PI_RUN_QUEUE,
      useFactory: (config: ConfigService<ConfigKeyPaths>) => ({
        redis: config.get<IRedisConfig>('redis'),
        // 任务队列前缀：生产默认 platform:pi-workflow；本地联调用 .env.development 的
        // PI_RUNTIME_QUEUE_PREFIX 覆盖为与本地 worker 相同的隔离前缀，避免任务被共享
        // Redis 上的服务器 worker 抢单（服务器侧控制面访问不到本地 tool-ocr 会 409）。
        prefix: env('PI_RUNTIME_QUEUE_PREFIX', 'platform:pi-workflow'),
        defaultJobOptions: { removeOnComplete: false, removeOnFail: false },
      }),
      inject: [ConfigService],
    }),
    GatewayModule,
    NetdiskModule,
    UserModule,
    MenuModule,
    PiCatalogModule,
  ],
  controllers: [PiWorkflowController],
  providers: [PiWorkflowService, PiResourceService, PiModelPolicyService, PiRuntimeGuard, PiStreamGuard, PiScopeService, PiArtifactHttpPolicy, PiToolProxyService],
  exports: [PiWorkflowService, PiResourceService],
})
export class PiWorkflowModule {}
