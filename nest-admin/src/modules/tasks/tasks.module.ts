import { DynamicModule, ExistingProvider, Module } from '@nestjs/common'

import { GwAccountJob } from '~/modules/gateway/account/gw-account.job'
import { GatewayModule } from '~/modules/gateway/gateway.module'
import { GwKeyJob } from '~/modules/gateway/key/gw-key.job'

import { LogModule } from '~/modules/system/log/log.module'
import { SystemModule } from '~/modules/system/system.module'

import { EmailJob } from './jobs/email.job'
import { HttpRequestJob } from './jobs/http-request.job'
import { LogClearJob } from './jobs/log-clear.job'

/** 本模块自带的任务（本地实例化 + 字符串别名） */
const localJobs = [LogClearJob, HttpRequestJob, EmailJob]

/**
 * 跨模块任务：单实例挂在归属模块（GatewayModule providers），
 * 此处仅建字符串别名（TaskService.callService 按类名解析 moduleRef.get('GwXxxJob')，
 * useExisting 引用 GatewayModule 导出的实例，不产生第二实例）。
 *
 * 注意（10-23 融合曾踩坑）：任务类必须在此注册别名，否则 sys_task 里
 * 'Service.method' 形式的 service 将解析失败（任务不存在），且失败只落
 * task 日志，不易察觉——account-reconcile 曾因此停跑。
 * 任务方法需加 @Mission() 装饰器（安全校验 checkHasMissionMeta）。
 */
const externalJobs = [GwAccountJob, GwKeyJob]

/**
 * auto create alias
 * {
 *    provide: 'LogClearJob',
 *    useExisting: LogClearJob,
 *  }
 */
function createAliasProviders(targets: any[]): ExistingProvider[] {
  const aliasProviders: ExistingProvider[] = []
  for (const p of targets) {
    aliasProviders.push({
      provide: p.name,
      useExisting: p,
    })
  }
  return aliasProviders
}

/**
 * 所有需要执行的定时任务都需要在这里注册
 */
@Module({})
export class TasksModule {
  static forRoot(): DynamicModule {
    // 使用Alias定义别名，使得可以通过字符串类型获取定义的Service，否则无法获取
    const aliasProviders = [
      ...createAliasProviders(localJobs),
      ...createAliasProviders(externalJobs),
    ]
    return {
      global: true,
      module: TasksModule,
      imports: [SystemModule, LogModule, GatewayModule],
      providers: [...localJobs, ...aliasProviders],
      exports: aliasProviders,
    }
  }
}
