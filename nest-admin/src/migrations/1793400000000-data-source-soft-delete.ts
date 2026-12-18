import { MigrationInterface, QueryRunner } from 'typeorm'
import { restoreReferenceRows } from './helpers/restore-reference-rows'

/**
 * 数据源模块：删除语义收敛为软删除 + 取消业务键 + 取消下架。
 *
 * 变更要点：
 * - 「下架」下线：brd_source.status / brd_row.row_status 移除，存量 disabled 数据转为 deleted = true
 * - 「业务键」下线：brd_source.business_key_column_id、brd_row.business_key/business_key_norm 移除；
 *   行身份改为 brd_row.id（uuid 永不变），brd_reference 改存 row_id
 * - 引用唯一键从 (source, ref_type, ref_id, business_key) 改为
 *   (source, ref_type, ref_id, coalesce(row_id, 全零 uuid))，兼容整源引用（row_id 为空）
 *
 * 幂等：开发环境开启 DB_SYNCHRONIZE 时列可能已被实体同步删掉，
 * 因此所有针对旧列的操作都先 hasColumn 判断，可重复执行。
 *
 * 不可逆说明：删掉的列与状态无法还原，down 只恢复表结构。
 */
export class DataSourceSoftDelete1793400000000 implements MigrationInterface {
  name = 'DataSourceSoftDelete1793400000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    const referenceTable = await queryRunner.hasTable('brd_reference')
    const rowTable = await queryRunner.hasTable('brd_row')
    const sourceTable = await queryRunner.hasTable('brd_source')

    // 1. 引用回填：旧数据按 business_key 找回对应的行 id（优先当前版本，其次最新版本）
    if (referenceTable && rowTable && sourceTable && (await queryRunner.hasColumn('brd_reference', 'business_key'))) {
      await restoreReferenceRows(queryRunner)
    }

    // 2. 数据源：下架态转软删，然后移除状态与业务键列
    if (sourceTable) {
      if (await queryRunner.hasColumn('brd_source', 'status'))
        await queryRunner.query(`UPDATE brd_source SET deleted = true WHERE status = 'disabled'`)
      await queryRunner.query(`ALTER TABLE brd_source DROP COLUMN IF EXISTS status`)
      await queryRunner.query(`ALTER TABLE brd_source DROP COLUMN IF EXISTS business_key_column_id`)
    }

    // 3. 数据行：下架态转软删，移除业务键与状态列
    if (rowTable) {
      if (await queryRunner.hasColumn('brd_row', 'row_status'))
        await queryRunner.query(`UPDATE brd_row SET deleted = true WHERE row_status = 'disabled'`)
      await queryRunner.query(`DROP INDEX IF EXISTS idx_brd_row_source_key`)
      await queryRunner.query(`ALTER TABLE brd_row DROP COLUMN IF EXISTS row_status`)
      await queryRunner.query(`ALTER TABLE brd_row DROP COLUMN IF EXISTS business_key`)
      await queryRunner.query(`ALTER TABLE brd_row DROP COLUMN IF EXISTS business_key_norm`)
    }

    // 4. 引用表：改以行 id 为锚点
    if (referenceTable) {
      await queryRunner.query(`DROP INDEX IF EXISTS uk_brd_reference`)
      await queryRunner.query(`ALTER TABLE brd_reference DROP COLUMN IF EXISTS business_key`)
      await queryRunner.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_reference
        ON brd_reference (source_id, ref_type, ref_id, coalesce(row_id, '00000000-0000-0000-0000-000000000000'::uuid))
      `)
    }

    // 5. 查询索引：AI 侧按 (源, 版本) 取未删除行
    if (rowTable) {
      await queryRunner.query(`
        CREATE INDEX IF NOT EXISTS idx_brd_row_source_version
        ON brd_row (source_id, version_id, ord) WHERE deleted = false
      `)
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_brd_row_source_version`)
    await queryRunner.query(`DROP INDEX IF EXISTS uk_brd_reference`)

    await queryRunner.query(`ALTER TABLE brd_reference ADD COLUMN IF NOT EXISTS business_key varchar(200) NOT NULL DEFAULT ''`)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_reference
      ON brd_reference (source_id, ref_type, ref_id, business_key)
    `)

    await queryRunner.query(`ALTER TABLE brd_row ADD COLUMN IF NOT EXISTS business_key varchar(200) NOT NULL DEFAULT ''`)
    await queryRunner.query(`ALTER TABLE brd_row ADD COLUMN IF NOT EXISTS business_key_norm varchar(200) NOT NULL DEFAULT ''`)
    await queryRunner.query(`ALTER TABLE brd_row ADD COLUMN IF NOT EXISTS row_status varchar(12) NOT NULL DEFAULT 'active'`)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_brd_row_source_key ON brd_row (source_id, business_key_norm)
    `)

    await queryRunner.query(`ALTER TABLE brd_source ADD COLUMN IF NOT EXISTS status varchar(16) NOT NULL DEFAULT 'active'`)
    await queryRunner.query(`ALTER TABLE brd_source ADD COLUMN IF NOT EXISTS business_key_column_id uuid`)
  }
}
