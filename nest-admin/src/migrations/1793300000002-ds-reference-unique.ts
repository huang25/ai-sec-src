import { MigrationInterface, QueryRunner } from 'typeorm'
import { restoreReferenceRows } from './helpers/restore-reference-rows'

/**
 * brd_reference 补唯一约束：同一 (数据源, 引用方类型, 引用方 id, 行) 只允许一条。
 *
 * 源级引用原先用 row_id = NULL，而 NULL 在唯一索引里互不相等，无法去重，
 * 因此统一用全零 uuid 占位（应用层对外仍映射为 null）。
 */
export class DsReferenceUnique1793300000002 implements MigrationInterface {
  name = 'DsReferenceUnique1793300000002'

  async up(queryRunner: QueryRunner): Promise<void> {
    await restoreReferenceRows(queryRunner)
    // 存量去重：把 NULL 视作同一占位后保留 id 最小的一条
    await queryRunner.query(`
      DELETE FROM brd_reference a
      USING brd_reference b
      WHERE a.id > b.id
        AND a.source_id = b.source_id
        AND a.ref_type = b.ref_type
        AND a.ref_id = b.ref_id
        AND COALESCE(a.row_id, '00000000-0000-0000-0000-000000000000')
          = COALESCE(b.row_id, '00000000-0000-0000-0000-000000000000')
    `)

    await queryRunner.query(`
      UPDATE brd_reference
      SET row_id = '00000000-0000-0000-0000-000000000000'
      WHERE row_id IS NULL
    `)

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_reference_target
      ON brd_reference (source_id, ref_type, ref_id, row_id)
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS uk_brd_reference_target')
    await queryRunner.query(`
      UPDATE brd_reference
      SET row_id = NULL
      WHERE row_id = '00000000-0000-0000-0000-000000000000'
    `)
  }
}
