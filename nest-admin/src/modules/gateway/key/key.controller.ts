import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Idempotence } from '~/common/decorators/idempotence.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { KeyAdminListDto, KeyCreateDto, KeyQuotaDto, KeyStatusDto, KeyUpdateDto } from './key.dto'
import { GwKeyService } from './key.service'

/**
 * 模型 API Key（K1~K4、K10 个人侧 + K8 管理侧）
 *
 * 个人侧本页全部为"我的密钥"自助接口：操作对象恒为当前登录用户，
 * 统一要求 key:view，创建另需 key:create。列表只回指纹；明文可随时经 K10 查回
 * （平台台账不落明文，实时从 new-api 读取）。
 *
 * 权限码 key:*（详设 D-08 两段式）：key:manage 用于管理侧（审计列表、跨用户
 * 启停/撤销、查回明文、默认密钥调额）；key:view 用于个人侧；key:create 用于创建。
 */
export const keyPermissions = definePermission('key', {
  VIEW: 'view',
  CREATE: 'create',
  MANAGE: 'manage',
} as const)

@ApiTags('Gateway - 模型密钥')
@Controller('keys')
@Perm(keyPermissions.VIEW)
export class KeyController {
  constructor(
    private readonly keyService: GwKeyService,
  ) {}

  @Get('self')
  @ApiOperation({ summary: 'K2 我的密钥列表（台账 + 过期推导，含已撤销）' })
  async listSelf(@AuthUser('uid') uid: number) {
    return this.keyService.listSelf(uid)
  }

  @Get('access-info')
  @ApiOperation({ summary: '获取 OpenAI 兼容接入地址（不返回密钥）' })
  accessInfo() {
    return this.keyService.accessInfo()
  }

  @Post()
  @ApiOperation({ summary: 'K1 创建密钥（明文仅本次响应一次性返回）' })
  @Perm([keyPermissions.VIEW, keyPermissions.CREATE])
  @Idempotence({ expired: 20 })
  async create(
    @Body() dto: KeyCreateDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.create(uid, {
      name: dto.name,
      expires_at: dto.expires_at,
      model_ids: dto.model_ids,
      allow_ips: dto.allow_ips,
      unlimited: dto.unlimited,
      quota_limit: dto.quota_limit,
    })
  }

  @Put(':id')
  @ApiOperation({ summary: '编辑本人密钥限制（默认密钥可编辑有效期、IP 和额度，名称与模型由系统维护）' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyUpdateDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.update(uid, id, dto)
  }

  @Post(':id/sync-models')
  @ApiOperation({ summary: '立即将本人默认密钥同步到全部有效授权模型' })
  async syncModels(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') uid: number) {
    return this.keyService.syncDefaultModels(uid, id)
  }

  @Post(':id/rotate')
  @ApiOperation({ summary: '换发本人密钥（创建新密钥后撤销旧密钥）' })
  @Idempotence({ expired: 20 })
  async rotate(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyCreateDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.rotate(uid, id, dto)
  }

  @Post(':id/plain')
  @ApiOperation({ summary: 'K10 查回平台默认密钥明文（自建密钥仅创建或换发成功时返回）' })
  async fetchPlain(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.fetchPlain(uid, id)
  }

  @Post(':id/status')
  @ApiOperation({ summary: 'K3 启用/停用密钥（仅本人；启用前校验未过期未耗尽且授权未清空）' })
  async setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyStatusDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.setStatus(uid, id, dto.enabled)
  }

  @Put(':id/quota')
  @ApiOperation({ summary: '个人侧调额（本人任意未撤销密钥：默认/自建均可；缺省 = 恢复不限量）' })
  async setQuota(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyQuotaDto,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.setQuota(uid, id, dto.quota_limit)
  }

  @Delete(':id')
  @ApiOperation({ summary: 'K4 撤销密钥（软删台账，new-api 侧立即失效；默认密钥不可撤销只能停用）' })
  async revoke(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') uid: number,
  ) {
    return this.keyService.revoke(uid, id, uid)
  }
}

@ApiTags('Gateway - 模型密钥')
@Controller('admin/keys')
export class KeyAdminController {
  constructor(
    private readonly keyService: GwKeyService,
  ) {}

  @Post(':id/sync-models')
  @ApiOperation({ summary: '管理侧立即同步默认密钥授权模型（key:manage）' })
  @Perm(keyPermissions.MANAGE)
  async syncModels(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') operatorId: number) {
    return this.keyService.syncDefaultModels(operatorId, id, true)
  }

  @Get()
  @ApiOperation({ summary: 'K8 管理审计列表（全部用户 Key，key:manage）' })
  @Perm(keyPermissions.MANAGE)
  async list(@Query() dto: KeyAdminListDto) {
    return this.keyService.adminList(dto)
  }

  @Post(':id/status')
  @ApiOperation({ summary: '管理侧跨用户启停（key:manage）' })
  @Perm(keyPermissions.MANAGE)
  async setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyStatusDto,
    @AuthUser('uid') operatorId: number,
  ) {
    return this.keyService.adminSetStatus(operatorId, id, dto.enabled)
  }

  @Post(':id/plain')
  @ApiOperation({ summary: '管理侧查回用户默认密钥明文（key:manage；自建密钥不支持查回）' })
  @Perm(keyPermissions.MANAGE)
  async fetchPlain(@Param('id', ParseIntPipe) id: number) {
    return this.keyService.adminFetchPlain(id)
  }

  @Delete(':id')
  @ApiOperation({ summary: '管理侧跨用户撤销（key:manage；默认密钥同规则不可撤销）' })
  @Perm(keyPermissions.MANAGE)
  async revoke(
    @Param('id', ParseIntPipe) id: number,
    @AuthUser('uid') operatorId: number,
  ) {
    return this.keyService.adminRevoke(operatorId, id)
  }

  @Put(':id/quota')
  @ApiOperation({ summary: '管理侧跨用户调额（key:manage；任意未撤销密钥，缺省 = 恢复不限量）' })
  @Perm(keyPermissions.MANAGE)
  async setQuota(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: KeyQuotaDto,
    @AuthUser('uid') operatorId: number,
  ) {
    return this.keyService.adminSetQuota(operatorId, id, dto.quota_limit)
  }
}
