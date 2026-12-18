import { Global, Module } from '@nestjs/common'

import { FileConfigModule } from '~/modules/system/file-config/file-config.module'

import { MinioService } from './minio.service'

@Global()
@Module({
  imports: [FileConfigModule],
  providers: [MinioService],
  exports: [MinioService],
})
export class MinioModule {}
