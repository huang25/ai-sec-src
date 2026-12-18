import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { EnterpriseConfigSchemeEntity } from './enterprise-config-scheme.entity'
import { EnterpriseConfigController } from './enterprise-config.controller'
import { EnterpriseConfigService } from './enterprise-config.service'

const services = [EnterpriseConfigService]

@Module({
  imports: [TypeOrmModule.forFeature([EnterpriseConfigSchemeEntity])],
  controllers: [EnterpriseConfigController],
  providers: [...services],
  exports: [...services],
})
export class EnterpriseConfigModule {}
