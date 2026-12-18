import { AppConfig, appRegToken, IAppConfig } from './app.config'
import { DatabaseConfig, dbRegToken, IDatabaseConfig } from './database.config'
import { GatewayConfig, gwRegToken, IGatewayConfig } from './gateway.config'
import { IMailerConfig, MailerConfig, mailerRegToken } from './mailer.config'
import { IMcpConfig, McpConfig, mcpRegToken } from './mcp.config'
import { IMinioConfig, MinioConfig, minioRegToken } from './minio.config'
import { IPiToolsConfig, PiToolsConfig, piToolsRegToken } from './pi-tools.config'
import { IRedisConfig, RedisConfig, redisRegToken } from './redis.config'
import { ISecurityConfig, SecurityConfig, securityRegToken } from './security.config'
import { ISwaggerConfig, SwaggerConfig, swaggerRegToken } from './swagger.config'

export * from './app.config'
export * from './database.config'
export * from './gateway.config'
export * from './mailer.config'
export * from './mcp.config'
export * from './minio.config'
export * from './pi-tools.config'
export * from './redis.config'
export * from './security.config'
export * from './swagger.config'

export interface AllConfigType {
  [appRegToken]: IAppConfig
  [dbRegToken]: IDatabaseConfig
  [gwRegToken]: IGatewayConfig
  [mailerRegToken]: IMailerConfig
  [mcpRegToken]: IMcpConfig
  [redisRegToken]: IRedisConfig
  [securityRegToken]: ISecurityConfig
  [swaggerRegToken]: ISwaggerConfig
  [minioRegToken]: IMinioConfig
  [piToolsRegToken]: IPiToolsConfig
}

export type ConfigKeyPaths = RecordNamePaths<AllConfigType>

export default {
  AppConfig,
  DatabaseConfig,
  GatewayConfig,
  MailerConfig,
  MinioConfig,
  McpConfig,
  PiToolsConfig,
  RedisConfig,
  SecurityConfig,
  SwaggerConfig,
}
