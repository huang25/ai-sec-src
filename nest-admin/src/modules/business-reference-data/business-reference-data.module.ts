import type { IMinioConfig, IRedisConfig } from '~/config'
import { BullModule } from '@nestjs/bull'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { MinioConfig, RedisConfig } from '~/config'

import { BusinessReferenceDataInternalController } from './business-reference-data-internal.controller'
import { BusinessReferenceDataController } from './business-reference-data.controller'
import { ReferenceChangeLogEntity } from './entities/reference-change-log.entity'
import { ReferenceColumnEntity } from './entities/reference-column.entity'
import { ReferenceRowEntity } from './entities/reference-row.entity'
import { ReferenceTableEntity } from './entities/reference-table.entity'
import { ReferenceTagEntity } from './entities/reference-tag.entity'
import { ReferenceColumnService } from './services/column.service'
import { ReferenceImportService } from './services/import.service'
import { ReferenceLookupService } from './services/lookup.service'
import { DS_OBJECT_CLEANUP, ReferenceObjectCleanupProcessor } from './services/object-cleanup.processor'
import { ReferenceQueryService } from './services/query.service'
import { ReferenceTableService } from './services/reference-table.service'
import { ReferenceRowService } from './services/row.service'
import { ReferenceTagService } from './services/tag.service'

/**
 * 业务基础数据模块。
 *
 * 管理业务基础数据表的导入、编辑、版本、有效列及引用。
 * AI 和其他业务调用方可按有效列查询，再将所需值写入业务记录。
 */
@Module({
  imports: [
    BullModule.registerQueueAsync({
      name: DS_OBJECT_CLEANUP,
      inject: [RedisConfig.KEY, MinioConfig.KEY],
      useFactory: (redis: IRedisConfig, storage: IMinioConfig) => ({
        redis,
        prefix: `platform:ds-cleanup:${storage.endPoint}:${storage.port}:${storage.bucket}`,
        defaultJobOptions: { attempts: 20, backoff: { type: 'fixed', delay: 60_000 }, removeOnComplete: true },
      }),
    }),
    TypeOrmModule.forFeature([
      ReferenceTableEntity,
      ReferenceColumnEntity,
      ReferenceRowEntity,
      ReferenceChangeLogEntity,
      ReferenceTagEntity,
    ]),
  ],
  controllers: [BusinessReferenceDataController, BusinessReferenceDataInternalController],
  providers: [
    ReferenceObjectCleanupProcessor,
    ReferenceTableService,
    ReferenceImportService,
    ReferenceColumnService,
    ReferenceRowService,
    ReferenceQueryService,
    ReferenceTagService,
    ReferenceLookupService,
  ],
  exports: [ReferenceTableService, ReferenceQueryService, ReferenceLookupService],
})
export class BusinessReferenceDataModule {}
