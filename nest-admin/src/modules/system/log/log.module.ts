import { forwardRef, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { AuditDeptScopeEntity } from '../../user/audit-dept-scope.entity'
import { UserEntity } from '../../user/user.entity'
import { UserModule } from '../../user/user.module'

import { CaptchaLogEntity } from './entities/captcha-log.entity'
import { LoginLogEntity } from './entities/login-log.entity'
import { OperationLogEntity } from './entities/operation-log.entity'
import { TaskLogEntity } from './entities/task-log.entity'
import { LogController } from './log.controller'
import { CaptchaLogService } from './services/captcha-log.service'
import { LoginLogService } from './services/login-log.service'
import { OperationLogService } from './services/operation-log.service'
import { TaskLogService } from './services/task-log.service'

const providers = [LoginLogService, TaskLogService, CaptchaLogService, OperationLogService]

@Module({
  imports: [
    TypeOrmModule.forFeature([LoginLogEntity, CaptchaLogEntity, TaskLogEntity, OperationLogEntity, UserEntity, AuditDeptScopeEntity]),
    // UserModule 与 LogModule 存在三方循环依赖
    // (RoleModule -> LogModule -> UserModule -> RoleModule)，需用 forwardRef 打破
    forwardRef(() => UserModule),
  ],
  controllers: [LogController],
  providers: [...providers],
  exports: [TypeOrmModule, ...providers],
})
export class LogModule {}
