import { Logger } from '@nestjs/common'
import { Client } from 'pg'
import { DataSourceOptions } from 'typeorm'

const logger = new Logger('DatabaseSchema')

/**
 * 平台业务 schema（gw_* 表所在）不存在时先建出来
 *
 * - synchronize=true 的开发环境：TypeORM 不会自动创建 schema，缺 schema 会直接启动失败
 * - synchronize=false 的生产环境：由迁移脚本创建，这里只是兜底
 *
 * 建 schema 需要 CREATE 权限；权限不足时只告警不阻断启动，
 * 由具备权限的角色执行迁移。
 */
export async function ensurePlatformSchema(options: DataSourceOptions): Promise<void> {
  if (options.type !== 'postgres')
    return

  const client = new Client({
    host: options.host as string,
    port: options.port,
    user: options.username,
    password: options.password,
    database: options.database,
  })

  try {
    await client.connect()
    await client.query('CREATE SCHEMA IF NOT EXISTS platform')
  }
  catch (err) {
    logger.warn(`创建 platform schema 失败（需具备 CREATE 权限）：${(err as Error).message}`)
  }
  finally {
    await client.end().catch(() => undefined)
  }
}
