import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { RoleEntity } from '~/modules/system/role/role.entity'

import { CapabilityController } from './capability/capability.controller'
import { CapabilityService } from './capability/capability.service'
import { DsCapabilityConfigEntity } from './capability/ds-capability-config.entity'
import { DsCapabilityExecutor } from './capability/ds-capability-executor.service'
import { DsRoleCapabilityEntity } from './capability/ds-role-capability.entity'

import { DatasourceController } from './datasource.controller'
import { DatasourceEntity } from './datasource.entity'
import { DatasourceService } from './datasource.service'

const services = [DatasourceService, DsCapabilityExecutor, CapabilityService]

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DatasourceEntity,
      DsCapabilityConfigEntity,
      DsRoleCapabilityEntity,
      RoleEntity,
    ]),
  ],
  controllers: [DatasourceController, CapabilityController],
  providers: [...services],
  exports: [TypeOrmModule, ...services],
})
export class DatasourceModule {}
