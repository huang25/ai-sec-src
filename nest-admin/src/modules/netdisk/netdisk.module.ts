import { Module } from '@nestjs/common'

import { RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'

import { OperationLogEntity } from '~/modules/system/log/entities/operation-log.entity'
import { LogModule } from '../system/log/log.module'
import { MenuModule } from '../system/menu/menu.module'
import { RoleModule } from '../system/role/role.module'

import { UserModule } from '../user/user.module'
import { NetDiskManageController } from './manager/manage.controller'
import { NetDiskManageService } from './manager/manage.service'
import { NetdiskFileEntity } from './meta/netdisk-file.entity'
import { NetdiskFileService } from './meta/netdisk-file.service'
import { NetDiskOverviewController } from './overview/overview.controller'
import { NetDiskOverviewService } from './overview/overview.service'
import { FilePermissionController } from './permission/file-permission.controller'
import { FilePermissionEntity } from './permission/file-permission.entity'
import { FilePermissionService } from './permission/file-permission.service'

import { NetdiskReviewController } from './review/netdisk-review.controller'
import { NetdiskReviewEntity } from './review/netdisk-review.entity'
import { NetdiskReviewService } from './review/netdisk-review.service'
import { MinioModule } from './storage/minio.module'

@Module({
  imports: [
    MinioModule,
    RoleModule,
    MenuModule,
    UserModule,
    LogModule,
    TypeOrmModule.forFeature([
      FilePermissionEntity,
      NetdiskFileEntity,
      NetdiskReviewEntity,
      OperationLogEntity,
    ]),
    RouterModule.register([
      {
        path: 'netdisk',
        module: NetdiskModule,
      },
    ]),
  ],
  controllers: [
    NetDiskManageController,
    NetDiskOverviewController,
    FilePermissionController,
    NetdiskReviewController,
  ],
  providers: [
    NetDiskManageService,
    NetDiskOverviewService,
    FilePermissionService,
    NetdiskFileService,
    NetdiskReviewService,
  ],
  exports: [MinioModule, NetDiskManageService, FilePermissionService, NetdiskFileService, NetdiskReviewService],
})
export class NetdiskModule {}
