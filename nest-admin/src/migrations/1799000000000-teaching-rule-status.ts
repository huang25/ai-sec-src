import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 自定义评测规则支持草稿保存：
 * 1. teaching_rules 新增 status 列（draft / published，默认 published）
 * 2. 存量数据默认视为已发布（published），对现有行为零影响
 * 草稿规则不会被新建任务选择（listRules?publishedOnly=true 过滤），评测走任务创建时的规则快照，与状态无关。
 */
export class TeachingRuleStatus1799000000000 implements MigrationInterface {
  name = 'TeachingRuleStatus1799000000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE teaching_rules
      ADD COLUMN IF NOT EXISTS status varchar(20) NOT NULL DEFAULT 'published'
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE teaching_rules DROP COLUMN IF EXISTS status`)
  }
}
