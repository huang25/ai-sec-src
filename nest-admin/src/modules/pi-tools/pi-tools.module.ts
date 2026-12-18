import { Module } from '@nestjs/common'

import { BusinessReferenceDataModule } from '~/modules/business-reference-data/business-reference-data.module'

import { PiToolsController } from './pi-tools.controller'
import { ToolBusinessReferenceDataService } from './tool-business-reference-data.service'
import { ToolOcrService } from './tool-ocr.service'
import { ToolSpeechTranscribeService } from './tool-speech-transcribe.service'
import { ToolVideoFrameService } from './tool-video-frame.service'

/**
 * 内置 MCP 工具模块。
 *
 * 收编原 tools/tool-ocr 独立服务：同一份适配逻辑（MinIO 代取 → OXR 解析 → 结果组装）
 * 改为 nest 进程内实现，以 /api/pi-tools/:code/mcp 的 MCP 形态暴露，注册进
 * pi_mcp_servers 后与外部 MCP 走完全相同的控制面代理链路（工具目录/探测/审计）。
 *
 * 新增 tool-speech-transcribe（语音转录）和 tool-video-frame（视频抽帧）两个内置工具，
 * 分别包装本地部署的 speech-transcribe-service（8600）和 video-frame-service（8700），
 * 适配层在 nest 进程内完成 MinIO 代取 → 上传 → 轮询 → 产物回传 MinIO 全流程。
 *
 * tool-business-reference-data（业务基础数据取数）在 pi-tools 内做适配，底层复用
 * BusinessReferenceDataModule 导出的 ReferenceLookupService，与对外 /mcp 共用同一套校验与查询。
 *
 * 产物归属（2026-11-05 解耦重构）：工具不感知任何业务实体，产物落在各自的
 * 工具域目录；调用方通过可选参数 business_scope/business_id 携带业务归属，
 * 归档到 netdisk/transcripts/{scope}/{id}/、netdisk/video-frames/{scope}/{id}/。
 * 路径模板统一见 artifact-paths.ts，业务方按同一模板直拼路径做台账回填。
 *
 * MinioService 由全局 MinioModule 提供，无需重复 import。
 */
@Module({
  imports: [BusinessReferenceDataModule],
  controllers: [PiToolsController],
  providers: [ToolOcrService, ToolSpeechTranscribeService, ToolVideoFrameService, ToolBusinessReferenceDataService],
  exports: [ToolOcrService, ToolSpeechTranscribeService, ToolVideoFrameService, ToolBusinessReferenceDataService],
})
export class PiToolsModule {}
