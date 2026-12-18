import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { FileConfigController } from './file-config.controller'
import { FileConfigEntity } from './file-config.entity'
import { FileConfigService } from './file-config.service'

const services = [FileConfigService]

@Module({
  imports: [TypeOrmModule.forFeature([FileConfigEntity])],
  controllers: [FileConfigController],
  providers: [...services],
  exports: [TypeOrmModule, ...services],
})
export class FileConfigModule {}
