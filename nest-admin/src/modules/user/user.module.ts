import { forwardRef, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { LogModule } from '../system/log/log.module'
import { MenuModule } from '../system/menu/menu.module'
import { ParamConfigModule } from '../system/param-config/param-config.module'

import { RoleModule } from '../system/role/role.module'

import { AuditDeptScopeEntity } from './audit-dept-scope.entity'
import { UserController } from './user.controller'
import { UserEntity } from './user.entity'
import { UserService } from './user.service'

const providers = [UserService]

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, AuditDeptScopeEntity]),
    // RoleModule 与 UserModule 存在三方循环依赖
    // (RoleModule -> LogModule -> UserModule -> RoleModule)，需用 forwardRef 打破
    forwardRef(() => RoleModule),
    MenuModule,
    ParamConfigModule,
    forwardRef(() => LogModule),
  ],
  controllers: [UserController],
  providers: [...providers],
  exports: [TypeOrmModule, ...providers],
})
export class UserModule {}
