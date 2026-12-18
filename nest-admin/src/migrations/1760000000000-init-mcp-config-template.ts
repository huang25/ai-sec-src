import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 初始化 MCP 配置模板到 sys_config 表
 */
export class InitMcpConfigTemplate1760000000000 implements MigrationInterface {
  name = 'InitMcpConfigTemplate1760000000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    const template = JSON.stringify(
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

    await queryRunner.query(
      `INSERT INTO sys_config (name, key, value, remark) VALUES ($1, $2, $3, $4) ON CONFLICT (key) DO NOTHING`,
      [
        'MCP TeleAgent 配置模板',
        'mcp_config_template',
        template,
        'TeleAgent 客户端 MCP 连接配置模板，支持占位符 {{mcpServiceUrl}} 和 {{secret}}',
      ],
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM sys_config WHERE key = 'mcp_config_template'`)
  }
}
