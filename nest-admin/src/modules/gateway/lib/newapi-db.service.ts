import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { Pool, QueryResult } from 'pg'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ConfigKeyPaths, IGatewayConfig } from '~/config'
import { ErrorEnum } from '~/constants/error-code.constant'

/**
 * new-api 数据库只读访问服务（数据概览统计与调用日志计费查询共用）
 *
 * 背景（数据概览详设 10.2 方案 A，2026-11-03 拍板）：
 * - newapi 与 nest_admin 同实例（DB_HOST/DB_PORT）不同 database；
 *   统计需同时聚合 logs（计费成功）与 conversation_logs（成败判定），
 *   HTTP 分页拉取在 30 天窗口下性能不可接受，故建立本只读直连。
 *
 * 硬纪律：
 * - **只读**：本服务仅放行 SELECT/WITH 开头语句，写操作一律拒绝
 *   （new-api 的 users/tokens/logs 表写路径必须走其 HTTP API，见 HANDOFF 第 5 节）；
 * - 连接懒创建（首次查询才建池），失败统一归一化 GW_NEWAPI_UNAVAILABLE；
 * - 调用方必须携带时间范围或精确的请求标识条件，禁止全表聚合。
 */
@Injectable()
export class NewapiDbService implements OnModuleDestroy {
  private readonly logger = new Logger(NewapiDbService.name)
  private pool: Pool | null = null

  constructor(
    private readonly configService: ConfigService<ConfigKeyPaths>,
  ) {}

  private get cfg() {
    return this.configService.get<IGatewayConfig>('gateway')!.newapiDb
  }

  private getPool(): Pool {
    if (this.pool)
      return this.pool
    const c = this.cfg
    if (!c.database || !c.username)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_CONFIG_MISSING)
    this.pool = new Pool({
      host: c.host,
      port: c.port,
      database: c.database,
      user: c.username,
      password: c.password,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      // 只读会话兜底：即使语句被绕过，服务端也拒绝写入（newapi 账号若有写权限，此处仍可挡应用侧误用）
      options: '-c default_transaction_read_only=on',
    })
    this.pool.on('error', (err) => {
      this.logger.warn(`newapi db idle client error: ${err.message}`)
    })
    return this.pool
  }

  /**
   * 只读查询（参数化）
   * @param sql 必须以 SELECT 或 WITH 开头
   */
  async query<T extends Record<string, any> = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    const normalized = sql.trimStart().toLowerCase()
    if (!normalized.startsWith('select') && !normalized.startsWith('with')) {
      this.logger.error(`rejected non-read sql: ${normalized.slice(0, 40)}`)
      throw new BusinessException(ErrorEnum.ILLEGAL_OPERATION_CANNOT_CONVERT_NODE_TYPE)
    }
    try {
      const pool = this.getPool()
      const result: QueryResult<T> = await pool.query<T>(sql, params as any[])
      return result.rows
    }
    catch (e: any) {
      if (e instanceof BusinessException)
        throw e
      this.logger.error(`newapi db query failed: ${e.message}`)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_UNAVAILABLE)
    }
  }

  onModuleDestroy() {
    void this.pool?.end().catch(() => {})
  }
}
