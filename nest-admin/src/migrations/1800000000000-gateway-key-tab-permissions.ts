import { MigrationInterface, QueryRunner } from 'typeorm'

/** 将 API Key 的个人和管控页签拆成可独立授权的按钮节点。 */
export class GatewayKeyTabPermissions1800000000000 implements MigrationInterface {
  name = 'GatewayKeyTabPermissions1800000000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    // 仅为新建的个人权限补齐存量授权，重放不会恢复管理员后来主动收回的权限。
    await queryRunner.query(`
      WITH buttons (name, permission, order_no) AS (
        VALUES ('我的 API Key', 'key:view', 0), ('密钥管控', 'key:manage', 1)
      ), inserted AS (
        INSERT INTO sys_menu (
          parent_id, name, path, type, permission, order_no, created_at, updated_at
        )
        SELECT p.id, b.name, '', 2, b.permission, b.order_no, now(), now()
        FROM sys_menu p CROSS JOIN buttons b
        WHERE p.path = '/gateway/key' AND p.type = 1
          AND NOT EXISTS (
            SELECT 1 FROM sys_menu m
            WHERE m.parent_id = p.id AND m.type = 2 AND m.permission = b.permission
          )
        RETURNING id, parent_id, permission
      )
      INSERT INTO sys_role_menus (role_id, menu_id)
      SELECT DISTINCT rm.role_id, b.id
      FROM inserted b JOIN sys_role_menus rm ON rm.menu_id = b.parent_id
      WHERE b.permission = 'key:view'
        AND NOT EXISTS (
          SELECT 1 FROM sys_role_menus existing
          WHERE existing.role_id = rm.role_id AND existing.menu_id = b.id
        )
    `)

    await queryRunner.query(`
      UPDATE sys_menu m
      SET name = CASE m.permission WHEN 'key:view' THEN '我的 API Key' ELSE '密钥管控' END,
          order_no = CASE m.permission WHEN 'key:view' THEN 0 ELSE 1 END,
          updated_at = now()
      WHERE m.type = 2 AND m.permission IN ('key:view', 'key:manage')
        AND m.parent_id IN (SELECT id FROM sys_menu WHERE path = '/gateway/key' AND type = 1)
    `)

    await queryRunner.query(`
      INSERT INTO sys_role_menus (role_id, menu_id)
      SELECT r.id, m.id FROM sys_role r CROSS JOIN sys_menu m
      WHERE r.value = 'admin' AND m.type = 2 AND m.permission IN ('key:view', 'key:manage')
        AND m.parent_id IN (SELECT id FROM sys_menu WHERE path = '/gateway/key' AND type = 1)
        AND NOT EXISTS (
          SELECT 1 FROM sys_role_menus rm WHERE rm.role_id = r.id AND rm.menu_id = m.id
        )
    `)
  }

  async down(): Promise<void> {
    // 权限节点可能已被管理员独立配置；回滚应用代码时保留这些授权数据。
  }
}
