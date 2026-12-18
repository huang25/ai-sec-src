import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { MinioModule } from '~/modules/netdisk/storage/minio.module'
import { PiScopeService } from '~/modules/pi-workflows/pi-scope.service'
import { UserModule } from '~/modules/user/user.module'
import {
  PiCapabilityController,
  PiExtSystemController,
  PiMcpController,
  PiSecretController,
  PiSkillController,
} from './pi-catalog.controller'
import { PiExtSystemEntity } from './pi-ext-system.entity'
import { PiExtSystemService } from './pi-ext-system.service'
import { PiMcpServerEntity } from './pi-mcp.entity'
import { PiMcpService } from './pi-mcp.service'
import { PiSecretEntity } from './pi-secret.entity'
import { PiSecretService } from './pi-secret.service'
import { PiSkillEntity } from './pi-skill.entity'
import { PiSkillService } from './pi-skill.service'

/**
 * PI 能力目录。
 *
 * - pi_skills        技能：压缩包上传，文件落对象存储
 * - pi_mcp_servers   MCP：config JSON + allowedTools + egressAllowlist
 * - pi_ext_systems   外部系统：config JSON（含 actions）+ egressAllowlist
 * - pi_secrets       通用凭据库（MCP / 外部系统已改为 config 内明文，此表保留给其他场景）
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      PiSecretEntity,
      PiSkillEntity,
      PiMcpServerEntity,
      PiExtSystemEntity,
    ]),
    MinioModule,
    UserModule,
  ],
  controllers: [
    PiSecretController,
    PiSkillController,
    PiMcpController,
    PiExtSystemController,
    PiCapabilityController,
  ],
  providers: [PiSecretService, PiSkillService, PiMcpService, PiExtSystemService, PiScopeService],
  exports: [PiSecretService, PiSkillService, PiMcpService, PiExtSystemService],
})
export class PiCatalogModule {}
