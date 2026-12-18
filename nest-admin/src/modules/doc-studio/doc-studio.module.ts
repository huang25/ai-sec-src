import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { PiRunEntity } from '~/modules/pi-workflows/pi-run.entity'
import { PiWorkflowModule } from '~/modules/pi-workflows/pi-workflow.module'

import { DocDocumentEntity } from './doc-document.entity'
import { DocExecutionEntity } from './doc-execution.entity'
import { DocExecutionService } from './doc-execution.service'
import { DocGenerationService } from './doc-generation.service'
import { DocMcpController } from './doc-mcp.controller'
import { DocStudioController } from './doc-studio.controller'
import { DocStudioService } from './doc-studio.service'
import { DocTemplateCategoryEntity } from './doc-template-category.entity'
import { DocTemplateCompileExecutionEntity } from './doc-template-compile-execution.entity'
import { DocTemplateCompileWorkflowService } from './doc-template-compile-workflow.service'
import { DocTemplateCompilerService } from './doc-template-compiler.service'
import { DocTemplateVersionEntity } from './doc-template-version.entity'
import { DocTemplateEntity } from './doc-template.entity'

/**
 * AI 文档生成（AI 工作台第三个场景）。
 *
 * 依赖说明：
 * - PiWorkflowModule 提供 PiWorkflowService（提交运行、按路径读产物）与
 *   PiResourceService（资源登记）；
 * - MinioService 由全局 MinioModule 提供；
 * - 过程流复用 pi-workflows 的 runs/:id/stream，前端按 runId 直连。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([DocTemplateEntity, DocTemplateCategoryEntity, DocDocumentEntity, DocTemplateVersionEntity, DocExecutionEntity, DocTemplateCompileExecutionEntity, PiRunEntity]),
    PiWorkflowModule,
  ],
  controllers: [DocStudioController, DocMcpController],
  providers: [DocStudioService, DocTemplateCompilerService, DocTemplateCompileWorkflowService, DocExecutionService, DocGenerationService],
  exports: [DocStudioService],
})
export class DocStudioModule {}
