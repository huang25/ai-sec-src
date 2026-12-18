import { Module } from '@nestjs/common'

import { RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'

import { AuthModule } from '../auth/auth.module'
import { LogModule } from '../system/log/log.module'

import { UserEntity } from '../user/user.entity'
import { GwAccountController } from './account/account.controller'
import { GwAccountService } from './account/account.service'
import { GwAccountJob } from './account/gw-account.job'
import { GwUserEventListener } from './account/user-event.listener'
import { GatewayAuditController } from './audit/gateway-audit.controller'
import { GatewayAuditService } from './audit/gateway-audit.service'
import { ChannelController } from './channel/channel.controller'
import { ChannelService } from './channel/channel.service'
import { ConversationLogController } from './conversation-log/conversation-log.controller'
import { ConversationLogService } from './conversation-log/conversation-log.service'
import { GatewayDashboardController } from './dashboard/gateway-dashboard.controller'
import { GatewayDashboardService } from './dashboard/gateway-dashboard.service'
import { GwAccountEntity } from './entities/gw-account.entity'
import { GwAuditLogEntity } from './entities/gw-audit-log.entity'
import { GwKeyEntity } from './entities/gw-key.entity'
import { GwModelGrantEntity } from './entities/gw-model-grant.entity'
import { GwModelEntity } from './entities/gw-model.entity'
import { GwTestRecordEntity } from './entities/gw-test-record.entity'
import { GrantController } from './grant/grant.controller'
import { GrantService } from './grant/grant.service'
import { GwHealthController } from './health/gw-health.controller'
import { GwConvergeService } from './key/gw-converge.service'
import { GwKeyJob } from './key/gw-key.job'
import { KeyAdminController, KeyController } from './key/key.controller'
import { GwKeyService } from './key/key.service'
import { GatewayRequestLogService } from './lib/gateway-request-log.service'
import { GwCredentialService } from './lib/gw-credential.service'
import { NewapiClientService } from './lib/newapi-client.service'
import { NewapiDbService } from './lib/newapi-db.service'
import { NewapiTokenApiService } from './lib/newapi-token-api.service'
import { ModelController } from './model/model.controller'
import { ModelService } from './model/model.service'
import { GwQuotaService } from './quota/quota.service'

/**
 * 模型网关模块（详设 V0.2，纯管理 API 实现版）
 *
 * 路由：/api/gw/**（RouterModule path='gw' + 全局前缀 api）
 * 架构：new-api = 网关引擎；nest 以超管账密登录换 access_token 调其管理接口，
 *       用户/渠道/模型/token 一对一接口同步；平台台账存 nest_admin 库（gw_*）。
 * 分层：channel / model / account / quota / grant / key（log 属后续阶段，详见详设 V0.2）
 *
 * UserService 经 EventEmitter2 发 user.* 事件（无模块依赖）；账户事件监听在此订阅。
 * GrantController 依赖 AuthService（查他人授权需校验 grant:view），故引入 AuthModule；
 * KeyAdminController 依赖 AuthService（管理侧 key:manage 鉴权）。
 */
@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      GwAccountEntity,
      UserEntity,
      GwModelEntity,
      GwModelGrantEntity,
      GwKeyEntity,
      GwTestRecordEntity,
      GwAuditLogEntity,
    ]),
    /** 数据概览：gw_accounts → 平台昵称映射 */
    TypeOrmModule.forFeature([UserEntity]),
    LogModule,
    RouterModule.register([
      { path: 'gw', module: GatewayModule },
    ]),
  ],
  controllers: [GwHealthController, ChannelController, ModelController, GwAccountController, ConversationLogController, GatewayAuditController, GatewayDashboardController, GrantController, KeyController, KeyAdminController],
  providers: [
    NewapiClientService,
    NewapiDbService,
    GatewayRequestLogService,
    GwCredentialService,
    NewapiTokenApiService,
    ChannelService,
    ModelService,
    GwAccountService,
    GwQuotaService,
    GwUserEventListener,
    ConversationLogService,
    GatewayAuditService,
    GatewayDashboardService,
    GrantService,
    GwKeyService,
    GwConvergeService,
    /** 定时任务（单实例在本模块，TasksModule 挂字符串别名解析） */
    GwKeyJob,
    GwAccountJob,
  ],
  exports: [
    NewapiClientService,
    NewapiDbService,
    GwCredentialService,
    NewapiTokenApiService,
    GwAccountService,
    GwQuotaService,
    GrantService,
    GwKeyService,
    /** 定时任务类（TasksModule 以 useExisting 别名引用，避免二次实例化） */
    GwKeyJob,
    GwAccountJob,
  ],
})
export class GatewayModule {}
