import { ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { env } from '~/global/env'
import { allGatewayChannels } from '~/modules/gateway/channel/channel-models'
import { GwModelEntity } from '~/modules/gateway/entities/gw-model.entity'
import { GrantService } from '~/modules/gateway/grant/grant.service'
import { NewapiClientService } from '~/modules/gateway/lib/newapi-client.service'
import { GwQuotaService } from '~/modules/gateway/quota/quota.service'

@Injectable()
export class PiModelPolicyService {
  constructor(
    private readonly grants: GrantService,
    private readonly quota: GwQuotaService,
    @InjectRepository(GwModelEntity) private readonly models: Repository<GwModelEntity>,
    private readonly client: NewapiClientService,
  ) {}

  /** 模型由网关路由到关联渠道；提交前尚未选定实际承接请求的渠道。 */
  private async describeModel(name: string): Promise<string> {
    let channels = '关联渠道暂无法获取'
    try {
      const model = await this.models.findOne({ where: { displayName: name }, select: { channelIds: true } })
      if (!model) {
        channels = '模型目录中未找到该模型'
      }
      else if (!model.channelIds?.length) {
        channels = '未配置关联渠道'
      }
      else {
        const ids = new Set(model.channelIds.map(Number))
        const associated = (await allGatewayChannels(this.client)).filter(channel => ids.has(Number(channel.id)))
        const labels = associated.filter(channel => typeof channel.name === 'string' && channel.name.trim()).map((channel) => {
          const status = Number(channel.status)
          return `「${channel.name.trim()}${status === 2 ? '（手动停用）' : status === 3 ? '（自动停用）' : status !== 1 ? '（状态未知）' : ''}」`
        })
        if (labels.length)
          channels = `关联渠道：${labels.join('、')}${associated.length < ids.size ? '，部分渠道暂无法获取' : ''}`
      }
    }
    catch { /* 渠道信息不可用时仍保留明确的模型与授权错误，不以查询异常覆盖。 */ }
    return `当前工作流使用模型「${name}」（${channels}）`
  }

  async authorize(model: string, userId: number) {
    if (model === 'ollama/qwen3.6:35b' && process.env.NODE_ENV !== 'production' && env('PI_RUNTIME_ALLOW_LOCAL_MODEL') === 'true')
      return { provider: 'ollama', policy: 'local-development-only' }
    if (!model.startsWith('newapi/') || model.length <= 7)
      throw new ForbiddenException('当前模型未在平台启用，或模型引用格式不正确')
    const effective = await this.grants.effective(userId)
    const modelName = model.slice(7)
    const grant = effective.items.find(item => item.displayName === modelName)
    if (!grant?.effective) {
      const description = await this.describeModel(modelName)
      const reason = grant?.reason ? `当前账号的模型授权未生效：${grant.reason}` : '当前账号未获得该模型授权'
      throw new ForbiddenException(`${description}；${reason}。请联系管理员在「模型网关 → 员工模型与额度」中为当前账号检查该模型授权；测评使用启动者自己的模型授权与额度。`)
    }
    const quota = await this.quota.getUserQuota(userId)
    if (quota.status !== 1 || quota.quota <= 0)
      throw new ForbiddenException('平台模型配额不可用或已用尽')
    return { provider: 'newapi', policy: 'platform-grant-and-shared-quota', model: model.slice(7) }
  }
}
