import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { PiRunEventEntity } from '~/modules/pi-workflows/pi-run-event.entity'
import { PiRunEntity } from '~/modules/pi-workflows/pi-run.entity'
import { PiScopeService } from '~/modules/pi-workflows/pi-scope.service'
import { PiWorkflowModule } from '~/modules/pi-workflows/pi-workflow.module'
import { DictItemModule } from '~/modules/system/dict-item/dict-item.module'
import { LogModule } from '~/modules/system/log/log.module'
import { UserModule } from '~/modules/user/user.module'

import { DrugController } from './drug.controller'
import { DrugService } from './drug.service'
import { PdfRenderService } from './pdf-render.service'
import { PharmacyAgentController } from './pharmacy-agent.controller'
import { PharmacyAgentService } from './pharmacy-agent.service'
import { PharmacyDrugFieldEntity } from './pharmacy-drug-field.entity'
import { PharmacyDrugEntity } from './pharmacy-drug.entity'
import { PharmacyMaterialController } from './pharmacy-material.controller'
import { PharmacyMaterialEntity } from './pharmacy-material.entity'
import { PharmacyMaterialService } from './pharmacy-material.service'
import { PharmacyReviewLogEntity } from './pharmacy-review-log.entity'
import { PrescriptionEntity } from './prescription.entity'

/**
 * 药房药单识别智能体（智能体应用第一个场景）。
 *
 * 依赖说明：PiWorkflowModule 提供 PiWorkflowService（提交运行）与
 * PiResourceService（资源登记）；MinioService 由全局 MinioModule 提供。
 * SSE 过程流复用 pi-workflows 的 runs/:id/stream 端点，前端按 runId 直连。
 *
 * 资料管理（pharmacy_drugs / pharmacy_materials）复用同一菜单权限，
 * 租户口径与 PI 体系一致（PiScopeService → user:<uid>）。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      PrescriptionEntity,
      PharmacyDrugEntity,
      PharmacyDrugFieldEntity,
      PharmacyReviewLogEntity,
      PharmacyMaterialEntity,
      PiRunEntity,
      PiRunEventEntity,
    ]),
    PiWorkflowModule,
    DictItemModule,
    UserModule,
    LogModule,
  ],
  controllers: [PharmacyAgentController, PharmacyMaterialController, DrugController],
  providers: [PharmacyAgentService, PharmacyMaterialService, PiScopeService, DrugService, PdfRenderService],
  exports: [PharmacyAgentService, PharmacyMaterialService],
})
export class PharmacyAgentModule {}
