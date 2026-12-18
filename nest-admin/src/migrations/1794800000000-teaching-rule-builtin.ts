import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 内置评测规则入库：
 * 1. teaching_rules 新增 code（内置英文标识）与 is_builtin（内置标记）两列
 * 2. 写入三套内置规则（record / observation / summary），带完整 dimensions，is_builtin=true
 * 内置规则不可编辑/删除，由 is_builtin 标记 + 后端拦截保证。
 */
export class TeachingRuleBuiltin1794800000000 implements MigrationInterface {
  name = 'TeachingRuleBuiltin1794800000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. 新增列
    await queryRunner.query(`
      ALTER TABLE teaching_rules
      ADD COLUMN IF NOT EXISTS code varchar(40) NULL,
      ADD COLUMN IF NOT EXISTS is_builtin boolean NOT NULL DEFAULT false
    `)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_teaching_rule_builtin ON teaching_rules (is_builtin)
    `)

    // 2. 写入内置规则（幂等：code 唯一，先删后插避免重复）
    await queryRunner.query(`
      DELETE FROM teaching_rules WHERE is_builtin = true
    `)

    // 精品课综合评测（record）— 四维度八指标
    await queryRunner.query(`
      INSERT INTO teaching_rules (name, code, mode, dimensions, text, is_builtin, created_by, created_at, updated_at)
      VALUES (
        '精品课综合评测',
        'record',
        'system',
        $1::jsonb,
        NULL,
        true,
        0,
        now(),
        now()
      )
    `, [JSON.stringify([
      { name: '目标内容', indicators: [{ name: '教学目标科学合理', score: 10 }, { name: '教学内容组织科学', score: 10 }] },
      { name: '教学过程', indicators: [{ name: '教学环节流畅紧凑', score: 15 }, { name: '教学方法策略适切', score: 15 }, { name: '信息技术融合有效', score: 15 }] },
      { name: '教学资源', indicators: [{ name: '教学设计明确恰当', score: 15 }, { name: '作业练习规范科学', score: 10 }] },
      { name: '技术规范', indicators: [{ name: '资源完整与摄制规范', score: 10 }] },
    ])])

    // 教学过程重点评测（observation）
    await queryRunner.query(`
      INSERT INTO teaching_rules (name, code, mode, dimensions, created_by, is_builtin, created_at, updated_at)
      VALUES (
        '教学过程重点评测',
        'observation',
        'system',
        $1::jsonb,
        0,
        true,
        now(),
        now()
      )
    `, [JSON.stringify([
      { name: '目标内容', indicators: [{ name: '教学目标科学合理', score: 10 }, { name: '教学内容组织科学', score: 10 }] },
      { name: '教学过程', indicators: [{ name: '教学环节流畅紧凑', score: 20 }, { name: '教学方法策略适切', score: 25 }, { name: '信息技术融合有效', score: 10 }] },
      { name: '教学资源', indicators: [{ name: '教学设计明确恰当', score: 10 }, { name: '作业练习规范科学', score: 10 }] },
      { name: '技术规范', indicators: [{ name: '资源完整与摄制规范', score: 5 }] },
    ])])

    // 教学资源重点评测（summary）
    await queryRunner.query(`
      INSERT INTO teaching_rules (name, code, mode, dimensions, created_by, is_builtin, created_at, updated_at)
      VALUES (
        '教学资源重点评测',
        'summary',
        'system',
        $1::jsonb,
        0,
        true,
        now(),
        now()
      )
    `, [JSON.stringify([
      { name: '目标内容', indicators: [{ name: '教学目标科学合理', score: 10 }, { name: '教学内容组织科学', score: 10 }] },
      { name: '教学过程', indicators: [{ name: '教学环节流畅紧凑', score: 10 }, { name: '教学方法策略适切', score: 10 }, { name: '信息技术融合有效', score: 15 }] },
      { name: '教学资源', indicators: [{ name: '教学设计明确恰当', score: 20 }, { name: '作业练习规范科学', score: 15 }] },
      { name: '技术规范', indicators: [{ name: '资源完整与摄制规范', score: 10 }] },
    ])])
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM teaching_rules WHERE is_builtin = true`)
    await queryRunner.query(`DROP INDEX IF EXISTS idx_teaching_rule_builtin`)
    await queryRunner.query(`ALTER TABLE teaching_rules DROP COLUMN IF EXISTS is_builtin`)
    await queryRunner.query(`ALTER TABLE teaching_rules DROP COLUMN IF EXISTS code`)
  }
}
