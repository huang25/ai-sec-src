import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 企业配置方案表：一行 = 一套品牌方案，config_json 存 5 项配置；
 * is_active 标记当前生效方案，is_builtin 标记不可编辑/删除的内置默认方案。
 * 建表时顺带落库内置方案「企业AI服务平台」并激活（仅表为空时）。
 */
export class EnterpriseConfigScheme1800200000001 implements MigrationInterface {
  name = 'EnterpriseConfigScheme1800200000001'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS sys_enterprise_config_scheme (
        id serial PRIMARY KEY,
        name varchar(50) NOT NULL,
        config_json text NOT NULL,
        is_active boolean NOT NULL DEFAULT false,
        is_builtin boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await queryRunner.query(`
      INSERT INTO sys_enterprise_config_scheme (name, config_json, is_active, is_builtin, created_at, updated_at)
      SELECT
        '企业AI服务平台',
        json_build_object(
          'platformLogoFull', '',
          'logoSingle', '',
          'name', '企业 AI 安全管理平台',
          'slogan', '让 AI 连接有序，让安全管理有度',
          'loginBackground', ''
        )::text,
        true,
        true,
        now(),
        now()
      WHERE NOT EXISTS (SELECT 1 FROM sys_enterprise_config_scheme)
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS sys_enterprise_config_scheme`)
  }
}
