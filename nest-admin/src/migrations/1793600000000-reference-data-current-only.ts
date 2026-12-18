import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ReferenceDataCurrentOnly1793600000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      LOCK TABLE business_reference_data_source, business_reference_data_source_version,
        business_reference_data_version_column, business_reference_data_row, business_reference_data_column,
        business_reference_data_reference, business_reference_data_change_log IN ACCESS EXCLUSIVE MODE
    `)

    const [check] = await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM business_reference_data_reference) AS has_references,
        EXISTS (
          SELECT 1 FROM business_reference_data_source s
          WHERE NOT s.deleted AND NOT EXISTS (
            SELECT 1 FROM business_reference_data_source_version v
            WHERE v.id = s.current_version_id AND v.source_id = s.id
          )
        ) AS broken_current
    `)
    if (check.has_references)
      throw new Error('确认存量行级和源级引用的业务值已独立保存后，先备份并清理登记，再执行迁移')
    if (check.broken_current)
      throw new Error('存在当前版本指针缺失或归属错误的基础数据表，迁移已停止')

    await queryRunner.query(`
      ALTER TABLE business_reference_data_source
        ADD COLUMN file_name varchar(400) NOT NULL DEFAULT '',
        ADD COLUMN file_size integer NOT NULL DEFAULT 0,
        ADD COLUMN file_mime varchar(120) NOT NULL DEFAULT '',
        ADD COLUMN object_key varchar(1024) NOT NULL DEFAULT '',
        ADD COLUMN checksum varchar(64) NOT NULL DEFAULT '',
        ADD COLUMN imported_at timestamptz
    `)
    await queryRunner.query(`
      UPDATE business_reference_data_source s
      SET file_name = v.file_name, file_size = v.file_size, file_mime = v.file_mime,
          object_key = v.object_key, checksum = v.checksum, imported_at = v.created_at
      FROM business_reference_data_source_version v
      WHERE v.id = s.current_version_id AND v.source_id = s.id
    `)
    await queryRunner.query(`
      DELETE FROM business_reference_data_row r WHERE r.deleted OR NOT EXISTS (
        SELECT 1 FROM business_reference_data_source s
        WHERE s.id = r.source_id AND s.current_version_id = r.version_id AND NOT s.deleted
      )
    `)
    await queryRunner.query(`
      UPDATE business_reference_data_row r
      SET cells = cells - retired.ids,
          manual_columns = ARRAY(
            SELECT id FROM unnest(r.manual_columns) AS id WHERE NOT (id = ANY(retired.ids))
          )
      FROM (
        SELECT source_id, array_agg(id::text) AS ids
        FROM business_reference_data_column WHERE deleted GROUP BY source_id
      ) retired
      WHERE retired.source_id = r.source_id
    `)
    await queryRunner.query(`
      UPDATE business_reference_data_source s
      SET row_count = (SELECT count(*) FROM business_reference_data_row r WHERE r.source_id = s.id),
          column_count = (SELECT count(*) FROM business_reference_data_column c WHERE c.source_id = s.id AND NOT c.deleted)
    `)
    await queryRunner.query('ALTER TABLE business_reference_data_row DROP COLUMN version_id')
    await queryRunner.query('ALTER TABLE business_reference_data_column DROP COLUMN first_version_no')
    await queryRunner.query('ALTER TABLE business_reference_data_change_log DROP COLUMN version_id')
    await queryRunner.query('ALTER TABLE business_reference_data_source DROP COLUMN current_version_id, DROP COLUMN version_count, DROP COLUMN ref_count')
    await queryRunner.query('DROP TABLE business_reference_data_reference, business_reference_data_version_column, business_reference_data_source_version')
    await queryRunner.query('CREATE INDEX idx_business_reference_data_row_source_ord ON business_reference_data_row (source_id, ord)')
    await queryRunner.query('CREATE INDEX idx_business_reference_data_row_source_live ON business_reference_data_row (source_id) WHERE deleted = false')
    await queryRunner.query('COMMENT ON TABLE business_reference_data_source IS \'业务基础数据表：当前数据及最近整表导入信息\'')
    await queryRunner.query('COMMENT ON TABLE business_reference_data_row IS \'当前业务基础数据行，cells 以列 ID 为键\'')
    await queryRunner.query('COMMENT ON TABLE business_reference_data_column IS \'当前业务基础数据列，ID 是当前行 cells 的键\'')
  }

  async down(): Promise<void> {
    throw new Error('当前数据迁移已清理历史行和引用，请通过迁移前备份回滚')
  }
}
