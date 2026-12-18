import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 操作日志数据权限优化：
 * 1. sys_user 表新增 is_auditor 字段
 * 2. 新建 sys_audit_dept_scope 表（审计人员部门级审计范围）
 */
export class OperationLogDataPermission1792800000000 implements MigrationInterface {
  name = 'OperationLogDataPermission1792800000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. sys_user 新增 is_auditor 字段
    await queryRunner.query(`
      ALTER TABLE sys_user
      ADD COLUMN IF NOT EXISTS is_auditor smallint NOT NULL DEFAULT 0
    `)

    // 2. 新建 sys_audit_dept_scope 表
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS sys_audit_dept_scope (
        id serial PRIMARY KEY,
        auditor_id int NOT NULL,
        dept_id int NOT NULL,
        status smallint NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uk_auditor_dept UNIQUE (auditor_id, dept_id)
      )
    `)

    // 索引
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_audit_dept_scope_auditor
      ON sys_audit_dept_scope (auditor_id)
    `)

    // 外键
    await queryRunner.query(`
      ALTER TABLE sys_audit_dept_scope
      ADD CONSTRAINT fk_audit_dept_scope_auditor
      FOREIGN KEY (auditor_id) REFERENCES sys_user(id) ON DELETE CASCADE
    `)

    await queryRunner.query(`
      ALTER TABLE sys_audit_dept_scope
      ADD CONSTRAINT fk_audit_dept_scope_dept
      FOREIGN KEY (dept_id) REFERENCES sys_dept(id) ON DELETE CASCADE
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS sys_audit_dept_scope`)
    await queryRunner.query(`ALTER TABLE sys_user DROP COLUMN IF EXISTS is_auditor`)
  }
}
