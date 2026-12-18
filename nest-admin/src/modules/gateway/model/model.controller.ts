import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm, PermAny } from '~/modules/auth/decorators/permission.decorator'

import { ModelListDto, ModelPriceUpdateDto } from './model.dto'
import { ModelService } from './model.service'

export const gwModelPermissions = definePermission('gw:model', {
  VIEW: 'view',
  MINE: 'mine',
  EDIT: 'edit',
} as const)

@ApiTags('Gateway - 模型网关·模型目录')
@Controller('models')
export class ModelController {
  constructor(private readonly modelService: ModelService) {}

  @Get()
  @ApiOperation({ summary: '模型列表（随渠道配置自动同步，附渠道名）' })
  @Perm(gwModelPermissions.VIEW)
  async list(@Query() dto: ModelListDto) {
    return await this.modelService.list(dto)
  }

  /**
   * 我的可用模型（普通用户视角，置于 :id 之前避免被 ParseIntPipe 吞掉）。
   * 有效集 = 授权有效 ∩ 模型启用 ∩ 账户已初始化；无需全量目录权限。
   * 调用日志的模型筛选也可读取本人的模型选项。
   */
  @Get('mine')
  @ApiOperation({ summary: '我的可用模型（我的模型或调用日志查看权限；仅本人有效授权模型）' })
  @PermAny(gwModelPermissions.MINE, 'gw:conv:view')
  async listMine(@Query() dto: ModelListDto, @AuthUser('uid') uid: number) {
    return await this.modelService.listMine(uid, dto)
  }

  @Get(':id')
  @ApiOperation({ summary: '模型详情（含计价快照与渠道）' })
  @Perm(gwModelPermissions.VIEW)
  async detail(@Param('id', ParseIntPipe) id: number) {
    return await this.modelService.detail(id)
  }

  @Put(':id/price')
  @ApiOperation({ summary: '修改计价（人民币元/百万 tokens，写回 new-api tiered billing_expr）' })
  @Perm(gwModelPermissions.EDIT)
  async updatePrice(@Param('id', ParseIntPipe) id: number, @Body() dto: ModelPriceUpdateDto, @AuthUser('uid') uid: number) {
    return await this.modelService.updatePrice(id, dto, uid)
  }
}
