import type { QueryRunner } from 'typeorm'

/** 在占位和去重之前解析旧业务键，保留无法映射的记录供人工核对。 */
export async function restoreReferenceRows(queryRunner: QueryRunner) {
  if (!await queryRunner.hasColumn('brd_reference', 'business_key'))
    return
  await queryRunner.query(`
    UPDATE brd_reference r
    SET row_id = sub.id
    FROM (
      SELECT DISTINCT ON (row.source_id, row.business_key)
        row.source_id,
        row.business_key,
        row.id
      FROM brd_row row
      JOIN brd_source src ON src.id = row.source_id
      WHERE row.business_key <> ''
      ORDER BY row.source_id, row.business_key,
               (row.version_id = src.current_version_id) DESC,
               row.created_at DESC, row.id
    ) sub
    WHERE (r.row_id IS NULL OR r.row_id = '00000000-0000-0000-0000-000000000000')
      AND r.business_key <> ''
      AND r.source_id = sub.source_id
      AND r.business_key = sub.business_key
  `)
  const unresolved = await queryRunner.query(`
    SELECT 1 FROM brd_reference
    WHERE business_key <> '' AND (row_id IS NULL OR row_id = '00000000-0000-0000-0000-000000000000')
    LIMIT 1
  `)
  if (unresolved.length)
    throw new Error('旧数据源引用无法映射到数据行，请核对备份与业务键后重试迁移')
}
