import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 文件审核独立页面菜单：
 * 在「文件中心 / 网盘管理」下提供 netdisk/review 页面，权限标识 netdisk:review:manage。
 *
 * - 超管角色（ROOT_ROLE_ID=1）自动拥有全部菜单权限
 * - 其他角色默认没有该权限，因此「文件审核」只有管理员能在菜单里看到
 * - 兼容两种历史状态：早期做成按钮权限（type=2）、或手工创建的同名占位菜单
 */
export class NetdiskReviewPermission1793000000000 implements MigrationInterface {
  name = 'NetdiskReviewPermission1793000000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. 兼容早期「按钮权限」版本
    await queryRunner.query(`
      DELETE FROM sys_menu
      WHERE permission = 'netdisk:review:manage' AND type = 2
    `)

    // 2. 已有同名占位菜单（手工维护的）直接改成真实页面
    await queryRunner.query(`
      UPDATE sys_menu
      SET path = 'review',
          component = 'netdisk/review',
          permission = 'netdisk:review:manage',
          type = 1,
          order_no = 253,
          updated_at = now()
      WHERE parent_id = 115
        AND name = '文件审核'
        AND (permission IS NULL OR permission <> 'netdisk:review:manage')
    `)

    // 3. 不存在则新建
    await queryRunner.query(`
      INSERT INTO sys_menu (
        parent_id, path, name, permission, type, icon, order_no, component,
        is_ext, ext_open_mode, keep_alive, show, status, created_at, updated_at
      )
      SELECT 115, 'review', '文件审核', 'netdisk:review:manage', 1, '', 253, 'netdisk/review',
             false, 1, 0, 1, 1, now(), now()
      WHERE NOT EXISTS (
        SELECT 1 FROM sys_menu WHERE permission = 'netdisk:review:manage'
      )
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM sys_role_menus
      WHERE menu_id IN (SELECT id FROM sys_menu WHERE permission = 'netdisk:review:manage')
    `)
    await queryRunner.query(`
      DELETE FROM sys_menu WHERE permission = 'netdisk:review:manage'
    `)
  }
}
