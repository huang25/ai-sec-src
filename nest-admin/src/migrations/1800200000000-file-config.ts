import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 文件对外访问配置单行表 + 系统管理「文件配置」菜单。
 *
 * 表内不预置业务值：首次读取时由 FileConfigService 按 env（MINIO_BUCKET /
 * MINIO_PUBLIC_DOMAIN）生成默认行，避免数据库种子把部署环境相关的桶名写死。
 */
export class FileConfig1800200000000 implements MigrationInterface {
  name = 'FileConfig1800200000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS file_config (
        id serial PRIMARY KEY,
        singleton smallint NOT NULL DEFAULT 1,
        path_prefix varchar(64) NOT NULL DEFAULT '/files',
        access_domain varchar(255),
        access_port int,
        storage_root varchar(255) NOT NULL DEFAULT 'ai-sec',
        public_base_url varchar(500),
        cdn_base_url varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `)

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS ux_file_config_singleton
      ON file_config (singleton)
    `)

    // 页面菜单：系统管理 → 文件配置
    await queryRunner.query(`
      INSERT INTO sys_menu (
        parent_id, path, name, permission, type, icon, order_no, component,
        is_ext, ext_open_mode, keep_alive, show, status, created_at, updated_at
      )
      SELECT 1, '/file-config', '文件配置', 'system:file-config:list', 1,
             'ep:folder-opened', 256, 'system/file-config/index',
             false, 1, 0, 1, 1, now(), now()
      WHERE NOT EXISTS (
        SELECT 1 FROM sys_menu WHERE permission = 'system:file-config:list'
      )
    `)

    // 按钮权限：查询 / 更新
    await queryRunner.query(`
      INSERT INTO sys_menu (
        parent_id, path, name, permission, type, icon, order_no, component,
        is_ext, ext_open_mode, keep_alive, show, status, created_at, updated_at
      )
      SELECT m.id, NULL, '查询', 'system:file-config:read', 2, '', 255, NULL,
             false, 1, 0, 1, 1, now(), now()
      FROM sys_menu m
      WHERE m.permission = 'system:file-config:list'
        AND NOT EXISTS (
          SELECT 1 FROM sys_menu WHERE permission = 'system:file-config:read'
        )
    `)

    await queryRunner.query(`
      INSERT INTO sys_menu (
        parent_id, path, name, permission, type, icon, order_no, component,
        is_ext, ext_open_mode, keep_alive, show, status, created_at, updated_at
      )
      SELECT m.id, NULL, '更新', 'system:file-config:update', 2, '', 255, NULL,
             false, 1, 0, 1, 1, now(), now()
      FROM sys_menu m
      WHERE m.permission = 'system:file-config:list'
        AND NOT EXISTS (
          SELECT 1 FROM sys_menu WHERE permission = 'system:file-config:update'
        )
    `)

    // 超管角色默认拥有权限
    await queryRunner.query(`
      INSERT INTO sys_role_menus (role_id, menu_id)
      SELECT 1, m.id
      FROM sys_menu m
      WHERE m.permission IN (
        'system:file-config:list',
        'system:file-config:read',
        'system:file-config:update'
      )
        AND NOT EXISTS (
          SELECT 1 FROM sys_role_menus rm
          WHERE rm.role_id = 1 AND rm.menu_id = m.id
        )
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM sys_role_menus
      WHERE menu_id IN (
        SELECT id FROM sys_menu
        WHERE permission LIKE 'system:file-config:%'
      )
    `)
    await queryRunner.query(`
      DELETE FROM sys_menu WHERE permission LIKE 'system:file-config:%'
    `)
    await queryRunner.query(`DROP TABLE IF EXISTS file_config`)
  }
}
