import type { FastifyRequest } from 'fastify'

import { ClassSerializerInterceptor, Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { ClsModule } from 'nestjs-cls'

import config from '~/config'
import { SharedModule } from '~/shared/shared.module'
import { getIp } from '~/utils/ip.util'

import { AllExceptionsFilter } from './common/filters/any-exception.filter'
import { UserThrottlerGuard } from './common/guards/user-throttler.guard'

import { IdempotenceInterceptor } from './common/interceptors/idempotence.interceptor'
import { TimeoutInterceptor } from './common/interceptors/timeout.interceptor'
import { TransformInterceptor } from './common/interceptors/transform.interceptor'
import { AuthModule } from './modules/auth/auth.module'
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard'
import { RbacGuard } from './modules/auth/guards/rbac.guard'
import { BusinessReferenceDataModule } from './modules/business-reference-data/business-reference-data.module'
import { DatasourceModule } from './modules/datasource/datasource.module'
import { DocStudioModule } from './modules/doc-studio/doc-studio.module'
import { GatewayModule } from './modules/gateway/gateway.module'
import { HealthModule } from './modules/health/health.module'
import { McpExternalModule } from './modules/mcp-external/mcp-external.module'
import { McpModule } from './modules/mcp/mcp.module'
import { NetdiskModule } from './modules/netdisk/netdisk.module'
import { PharmacyAgentModule } from './modules/pharmacy-agent/pharmacy-agent.module'
import { PiCatalogModule } from './modules/pi-catalog/pi-catalog.module'
import { PiToolsModule } from './modules/pi-tools/pi-tools.module'
import { PiWorkflowModule } from './modules/pi-workflows/pi-workflow.module'
import { SseModule } from './modules/sse/sse.module'
import { SystemModule } from './modules/system/system.module'
import { TasksModule } from './modules/tasks/tasks.module'
import { TeachingAgentModule } from './modules/teaching-agent/teaching-agent.module'
import { TodoModule } from './modules/todo/todo.module'
import { ToolsModule } from './modules/tools/tools.module'
import { DatabaseModule } from './shared/database/database.module'

import { SocketModule } from './socket/socket.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      expandVariables: true,
      // 指定多个 env 文件时，第一个优先级最高
      envFilePath: ['.env.local', `.env.${process.env.NODE_ENV}`, '.env'],
      load: [...Object.values(config)],
    }),
    // 启用 CLS 上下文
    ClsModule.forRoot({
      global: true,
      // https://github.com/Papooch/nestjs-cls/issues/92
      interceptor: {
        mount: true,
        setup: (cls, context) => {
          const req = context.switchToHttp().getRequest<FastifyRequest<{ Params: { id?: string } }>>()
          if (req.params?.id && req.body) {
            // 供自定义参数验证器(UniqueConstraint)使用
            cls.set('operateId', Number.parseInt(req.params.id))
          }
          // 注入请求上下文，供操作日志自动采集 ip/ua
          cls.set('ip', getIp(req))
          cls.set('ua', req.headers['user-agent'] || '')
        },
      },
    }),
    SharedModule,
    DatabaseModule,

    AuthModule,
    SystemModule,
    TasksModule.forRoot(),
    ToolsModule,
    SocketModule,
    HealthModule,
    SseModule,
    NetdiskModule,

    // biz

    DatasourceModule,
    BusinessReferenceDataModule,
    GatewayModule,
    McpModule,
    McpExternalModule,
    PharmacyAgentModule,
    TeachingAgentModule,
    DocStudioModule,
    PiCatalogModule,
    PiToolsModule,
    PiWorkflowModule,

    // end biz

    TodoModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },

    { provide: APP_INTERCEPTOR, useClass: ClassSerializerInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_INTERCEPTOR, useFactory: () => new TimeoutInterceptor(15 * 1000) },
    { provide: APP_INTERCEPTOR, useClass: IdempotenceInterceptor },

    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RbacGuard },
    { provide: APP_GUARD, useClass: UserThrottlerGuard },

  ],
})
export class AppModule {}
