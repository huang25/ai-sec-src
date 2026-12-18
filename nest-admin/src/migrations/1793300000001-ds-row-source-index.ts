import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * brd_row 补「按源查询」的部分索引。
 *
 * 原先只有 (version_id, ord)，按 source_id 过滤（统计行数、按源对账、
 * 按源查历史行）会退化成全表扫描；这里用部分索引只覆盖未删除行，体积更小。
 */
export class DsRowSourceIndex1793300000001 implements MigrationInterface {
  name = 'DsRowSourceIndex1793300000001'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_brd_row_source_version
      ON brd_row (source_id, version_id)
      WHERE deleted = false
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_brd_row_source_version')
  }
}
