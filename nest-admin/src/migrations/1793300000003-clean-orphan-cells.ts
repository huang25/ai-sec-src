import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 清理 brd_row.cells 中无法关联到列定义或所属版本列快照的孤儿键，
 * 并同步移除这些键的人工修改标记。已软删除列的值用于历史回查。
 * 分批（每批 2000 行）执行，避免一次性重写整表 jsonb。
 */
export class CleanOrphanCells1793300000003 implements MigrationInterface {
  name = 'CleanOrphanCells1793300000003'

  async up(queryRunner: QueryRunner): Promise<void> {
    const batch = 2000
    for (let round = 0; round < 200; round++) {
      const updated: Array<{ id: string }> = await queryRunner.query(`
        WITH stale AS (
          SELECT r.id, orphan.keys
          FROM brd_row r
          CROSS JOIN LATERAL (
            SELECT ARRAY(
              SELECT k.key
              FROM jsonb_object_keys(r.cells) AS k(key)
              WHERE k.key ~ '^[0-9a-fA-F-]{36}$'
                AND NOT EXISTS (
                  SELECT 1 FROM brd_column c
                  WHERE c.id::text = k.key AND c.source_id = r.source_id
                )
                AND NOT EXISTS (
                  SELECT 1 FROM brd_version_column vc
                  WHERE vc.version_id = r.version_id AND vc.column_id::text = k.key
                )
            ) AS keys
          ) orphan
          WHERE cardinality(orphan.keys) > 0
          LIMIT ${batch}
        )
        UPDATE brd_row r
        SET cells = r.cells - orphan.keys,
            manual_columns = ARRAY(
              SELECT elem
              FROM unnest(r.manual_columns) AS elem
              WHERE elem <> ALL(orphan.keys)
            )
        FROM stale orphan
        WHERE r.id = orphan.id
        RETURNING r.id
      `)
      if (!updated.length)
        break
    }
  }

  async down(): Promise<void> {
    // 孤儿键属于脏数据，无法也不应恢复
  }
}
