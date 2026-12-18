import { Controller, Get } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { Public } from '~/modules/auth/decorators/public.decorator'

import { GwAccountEntity } from '../entities/gw-account.entity'
import { GwKeyEntity } from '../entities/gw-key.entity'
import { GwModelEntity } from '../entities/gw-model.entity'
import { NewapiClientService } from '../lib/newapi-client.service'

/**
 * 模型网关自检（详设 7：启动自检全绿）
 *
 * 只返回组件名与状态，不回显地址/凭据；@Public 便于部署后冒烟验证。
 * F1：任一依赖失败仅降级标记，不阻断服务启动。
 */
@ApiTags('Gateway - 模型网关')
@Controller('health')
export class GwHealthController {
  constructor(
    private readonly newapiClient: NewapiClientService,
    @InjectRepository(GwAccountEntity)
    private readonly accountRepo: Repository<GwAccountEntity>,
    @InjectRepository(GwKeyEntity)
    private readonly keyRepo: Repository<GwKeyEntity>,
    @InjectRepository(GwModelEntity)
    private readonly modelRepo: Repository<GwModelEntity>,
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: '网关模块依赖自检（new-api 探活 / 超管登录 / 业务表）' })
  async check() {
    const checks: Record<string, { ok: boolean, detail?: string }> = {}

    // 1. new-api 服务探活（公开端点，经客户端公共方法 statusProbe）
    const alive = await this.newapiClient.statusProbe()
    checks.newapiStatus = { ok: alive, detail: alive ? undefined : '连接失败' }

    // 2. 超管账密登录链路（真实调用 /api/user/self 验证 access_token 换取与续期）
    try {
      const self = await this.newapiClient.get('/api/user/self')
      checks.newapiAdminApi = { ok: !!self?.id, detail: self?.id ? undefined : '响应异常' }
    }
    catch (e: any) {
      checks.newapiAdminApi = { ok: false, detail: e.message }
    }

    // 3. 业务表可访问（gw_* 已建且可查询）
    try {
      await this.accountRepo.count()
      await this.keyRepo.count()
      await this.modelRepo.count()
      checks.gwTables = { ok: true }
    }
    catch (e: any) {
      checks.gwTables = { ok: false, detail: e.message }
    }

    const allOk = Object.values(checks).every(c => c.ok)
    return { allOk, checks }
  }
}
