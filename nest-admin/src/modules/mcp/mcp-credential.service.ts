import { createHash } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectEntityManager, InjectRepository } from '@nestjs/typeorm'
import { FastifyRequest } from 'fastify'
import { EntityManager, Repository } from 'typeorm'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ConfigKeyPaths, IMcpConfig } from '~/config'
import { ErrorEnum } from '~/constants/error-code.constant'
import { ParamConfigService } from '~/modules/system/param-config/param-config.service'
import { generateRandomValue } from '~/utils'

import { McpCredentialEntity } from './mcp-credential.entity'
import { McpUsageLogEntity } from './mcp-usage-log.entity'

/** TeleAgent 配置模板默认值 */
const DEFAULT_CONFIG_TEMPLATE = JSON.stringify(
  {
    mcpServers: {
      'ai-sec': {
        url: '{{mcpServiceUrl}}',
        headers: { Authorization: 'Bearer {{secret}}' },
      },
    },
  },
  null,
  2,
)

/** 密钥前缀 */
const SECRET_PREFIX = 'mcp-'

@Injectable()
export class McpCredentialService {
  private readonly logger = new Logger(McpCredentialService.name)

  constructor(
    private readonly configService: ConfigService<ConfigKeyPaths>,
    private readonly paramConfigService: ParamConfigService,
    @InjectRepository(McpCredentialEntity)
    private readonly credentialRepo: Repository<McpCredentialEntity>,
    @InjectRepository(McpUsageLogEntity)
    private readonly usageLogRepo: Repository<McpUsageLogEntity>,
    @InjectEntityManager()
    private readonly entityManager: EntityManager,
  ) {}

  // ─── 服务地址解析 ──────────────────────────────────────────────

  /**
   * 解析 MCP 服务地址（按优先级）：
   * 有访问请求时按访问地址推导；无请求上下文才使用环境变量兜底。
   */
  resolveMcpServiceUrl(req?: FastifyRequest): string {
    const mcpConfig = this.configService.get<IMcpConfig>('mcp')!

    // 个人接入地址优先保留访问域名和端口，避免配置中的内网地址覆盖公网入口。
    if (req) {
      const host = req.headers.host || 'localhost'
      const forwardedProto = req.headers['x-forwarded-proto'] as string | undefined
      const protocol = forwardedProto || (req.protocol ?? 'http')
      const path = mcpConfig.mcpServicePath || '/mcp'
      return `${protocol}://${host}${path}`
    }

    return mcpConfig.mcpServiceUrl || `http://localhost${mcpConfig.mcpServicePath || '/mcp'}`
  }

  // ─── 配置模板 ──────────────────────────────────────────────────

  /**
   * 读取 TeleAgent 配置模板并替换动态占位符。
   * - {{mcpServiceUrl}} → 服务地址
   * - {{secret}} → 完整密钥或脱敏指纹
   */
  async renderConfigTemplate(mcpServiceUrl: string, secret: string): Promise<string> {
    const mcpConfig = this.configService.get<IMcpConfig>('mcp')!
    const templateKey = mcpConfig.configTemplateKey || 'mcp_config_template'

    let template: string | null = null
    try {
      template = await this.paramConfigService.findValueByKey(templateKey)
    }
    catch (e) {
      this.logger.warn(`read config template failed: ${(e as Error).message}, use default`)
    }

    const tpl = template || DEFAULT_CONFIG_TEMPLATE
    return tpl
      .replace(/\{\{mcpServiceUrl\}\}/g, mcpServiceUrl)
      .replace(/\{\{secret\}\}/g, secret)
  }

  // ─── 密钥生成与哈希 ────────────────────────────────────────────

  /** 生成随机密钥：mcp-{32位随机hex} */
  private generateSecret(): string {
    return `${SECRET_PREFIX}${generateRandomValue(32, '0123456789abcdef')}`
  }

  /** SHA-256 哈希 */
  private hashSecret(secret: string): string {
    return createHash('sha256').update(secret).digest('hex')
  }

  /** 生成脱敏指纹：前 4 + ... + 后 4 */
  private makeFingerprint(secret: string): string {
    if (secret.length <= 8)
      return `${secret.slice(0, 4)}****`
    return `${secret.slice(0, 4)}****${secret.slice(-4)}`
  }

  // ─── 核心业务方法 ──────────────────────────────────────────────

  /**
   * 查看状态（P0）
   */
  async getStatus(uid: number, req?: FastifyRequest) {
    const credential = await this.credentialRepo.findOneBy({ userId: uid })
    const mcpServiceUrl = this.resolveMcpServiceUrl(req)

    if (!credential) {
      return {
        mcpServiceUrl,
        status: 'not_active' as const,
        fingerprint: null,
        createdAt: null,
        lastUsedAt: null,
        configExample: await this.renderConfigTemplate(mcpServiceUrl, '（开通后显示）'),
      }
    }

    const status = credential.status === 'active' ? 'active' : 'disabled'
    return {
      mcpServiceUrl,
      status,
      fingerprint: credential.fingerprint,
      createdAt: credential.createdAt,
      lastUsedAt: credential.lastUsedAt,
      configExample: await this.renderConfigTemplate(mcpServiceUrl, credential.fingerprint),
    }
  }

  /**
   * 开通（P0）— 幂等 + 并发安全
   */
  async activate(uid: number, req?: FastifyRequest) {
    return this.entityManager.transaction(async (manager) => {
      // 行级锁，防止并发开通
      const existing = await manager
        .createQueryBuilder(McpCredentialEntity, 'c')
        .setLock('pessimistic_write')
        .where('c.user_id = :uid', { uid })
        .getOne()

      if (existing?.status === 'active')
        throw new BusinessException(ErrorEnum.MCP_CREDENTIAL_ALREADY_ACTIVE)

      const secret = this.generateSecret()
      const secretHash = this.hashSecret(secret)
      const fingerprint = this.makeFingerprint(secret)
      const mcpServiceUrl = this.resolveMcpServiceUrl(req)

      if (existing) {
        // 已存在但已停用 → 重新开通（生成新密钥）
        existing.secretHash = secretHash
        existing.fingerprint = fingerprint
        existing.status = 'active'
        existing.lastUsedAt = null
        existing.version += 1
        await manager.save(existing)
      }
      else {
        await manager.save(manager.create(McpCredentialEntity, {
          userId: uid,
          secretHash,
          fingerprint,
          status: 'active',
          version: 1,
        }))
      }

      const configExample = await this.renderConfigTemplate(mcpServiceUrl, secret)

      return {
        mcpServiceUrl,
        secret,
        fingerprint,
        configExample,
      }
    })
  }

  /**
   * 停用（P0）— 立即生效
   */
  async disable(uid: number): Promise<void> {
    const credential = await this.credentialRepo.findOneBy({ userId: uid })
    if (!credential)
      throw new BusinessException(ErrorEnum.MCP_CREDENTIAL_NOT_FOUND)
    if (credential.status === 'disabled')
      return

    credential.status = 'disabled'
    await this.credentialRepo.save(credential)
  }

  /**
   * 重置（P0）— 旧值失效，生成新值，返回明文一次
   */
  async reset(uid: number, req?: FastifyRequest) {
    return this.entityManager.transaction(async (manager) => {
      const existing = await manager
        .createQueryBuilder(McpCredentialEntity, 'c')
        .setLock('pessimistic_write')
        .where('c.user_id = :uid', { uid })
        .getOne()

      if (!existing)
        throw new BusinessException(ErrorEnum.MCP_CREDENTIAL_NOT_FOUND)

      const secret = this.generateSecret()
      const secretHash = this.hashSecret(secret)
      const fingerprint = this.makeFingerprint(secret)
      const mcpServiceUrl = this.resolveMcpServiceUrl(req)

      existing.secretHash = secretHash
      existing.fingerprint = fingerprint
      existing.status = 'active'
      existing.lastUsedAt = null
      existing.version += 1
      await manager.save(existing)

      const configExample = await this.renderConfigTemplate(mcpServiceUrl, secret)

      return {
        mcpServiceUrl,
        secret,
        fingerprint,
        configExample,
      }
    })
  }

  // ─── 使用记录（P2）────────────────────────────────────────────

  /**
   * 分页查询使用记录
   */
  async getUsageLogs(uid: number, page = 1, pageSize = 10) {
    const take = Math.min(Math.max(pageSize, 1), 100)
    const skip = (Math.max(page, 1) - 1) * take
    const qb = this.usageLogRepo.createQueryBuilder('log')
      .where('log.userId = :uid', { uid })
      .orderBy('log.createdAt', 'DESC')
      .addOrderBy('log.id', 'DESC')
      .skip(skip)
      .take(take)
    const [items, total] = await Promise.all([qb.getMany(), qb.clone().getCount()])
    return { items, total, page: Math.max(page, 1), pageSize: take }
  }

  /**
   * 记录使用日志（供 MCP 服务调用）
   */
  async logUsage(uid: number, action: string, result: 'success' | 'failed', detail?: string): Promise<void> {
    await this.usageLogRepo.save({
      userId: uid,
      action,
      result,
      detail,
    })
  }

  // ─── 密钥验证（供 MCP 服务调用）──────────────────────────────

  /**
   * 验证密钥有效性，返回用户 ID；无效返回 null。
   * 验证成功时更新 last_used_at。
   */
  async verify(secret: string): Promise<number | null> {
    if (!secret?.startsWith(SECRET_PREFIX))
      return null

    const secretHash = this.hashSecret(secret)
    const credential = await this.credentialRepo.findOneBy({
      secretHash,
      status: 'active',
    })

    if (!credential)
      return null

    // 更新最近使用时间
    await this.credentialRepo.update(credential.id, { lastUsedAt: new Date() })
    return credential.userId
  }
}
