import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 补齐「新建文件夹」按钮权限 netdisk:manage:mkdir。
 *
 * 后端权限常量里有该权限，但历史初始化数据缺失，导致按角色管理控制时
 * 连超管都拿不到，前端「新建文件夹」按钮会被隐藏。
 */
export class NetdiskMkdirPermission1793200000000 implements MigrationInterface {
  name = 'NetdiskMkdirPermission1793200000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO sys_menu (
        parent_id, path, name, permission, type, icon, order_no, component,
        is_ext, ext_open_mode, keep_alive, show, status, created_at, updated_at
      )
      SELECT 116, NULL, '新建文件夹', 'netdisk:manage:mkdir', 2, '', 255, NULL,
             false, 1, 1, 1, 1, now(), now()
      WHERE NOT EXISTS (
        SELECT 1 FROM sys_menu WHERE permission = 'netdisk:manage:mkdir'
      )
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM sys_role_menus
      WHERE menu_id IN (SELECT id FROM sys_menu WHERE permission = 'netdisk:manage:mkdir')
    `)
    await queryRunner.query(`
      DELETE FROM sys_menu WHERE permission = 'netdisk:manage:mkdir'
    `)
  }
}
