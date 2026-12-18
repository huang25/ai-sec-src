import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ReferenceDataNumericIdentifiers1793700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      LOCK TABLE business_reference_data_source, business_reference_data_row,
        business_reference_data_column, business_reference_data_change_log IN ACCESS EXCLUSIVE MODE
    `)
    const [orderCheck] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM business_reference_data_row GROUP BY source_id, ord HAVING count(*) > 1
      ) AS duplicated
    `)
    if (orderCheck.duplicated)
      throw new Error('同一业务基础数据表存在重复行序号，迁移已停止')

    await queryRunner.query(`
      ALTER TABLE business_reference_data_column ADD COLUMN next_id bigint;
      ALTER TABLE business_reference_data_row ADD COLUMN next_id bigint;

      UPDATE business_reference_data_column c SET next_id = numbered.next_id
      FROM (
        SELECT id, row_number() OVER (ORDER BY source_id, ord, id) AS next_id
        FROM business_reference_data_column
      ) numbered
      WHERE c.id = numbered.id;

      CREATE TEMP TABLE reference_data_column_number_map ON COMMIT DROP AS
      SELECT source_id, jsonb_object_agg(id::text, next_id::text) AS ids
      FROM business_reference_data_column GROUP BY source_id;
      CREATE UNIQUE INDEX ON reference_data_column_number_map (source_id)
    `)

    const [cellCheck] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM business_reference_data_row r
        LEFT JOIN reference_data_column_number_map m USING (source_id)
        WHERE NOT (COALESCE(m.ids, '{}'::jsonb) ?& ARRAY(SELECT jsonb_object_keys(r.cells)))
           OR EXISTS (
             SELECT 1 FROM unnest(r.manual_columns) AS edited(old_id)
             WHERE m.ids ->> edited.old_id IS NULL
           )
      ) AS unmapped
    `)
    if (cellCheck.unmapped)
      throw new Error('存在无法对应列定义的 cells 键或人工编辑标记，迁移已停止')

    await queryRunner.query(`
      UPDATE business_reference_data_row r
      SET next_id = numbered.next_id,
          cells = COALESCE((
            SELECT jsonb_object_agg(m.ids ->> cell.key, cell.value)
            FROM jsonb_each(r.cells) AS cell
          ), '{}'::jsonb),
          manual_columns = ARRAY(
            SELECT m.ids ->> edited.old_id
            FROM unnest(r.manual_columns) WITH ORDINALITY AS edited(old_id, position)
            ORDER BY edited.position
          )
      FROM (
        SELECT id, source_id, row_number() OVER (ORDER BY source_id, ord, id) AS next_id
        FROM business_reference_data_row
      ) numbered
      LEFT JOIN reference_data_column_number_map m USING (source_id)
      WHERE r.id = numbered.id
    `)

    for (const table of ['business_reference_data_column', 'business_reference_data_row']) {
      await queryRunner.query(`
        ALTER TABLE ${table} DROP COLUMN id;
        ALTER TABLE ${table} RENAME COLUMN next_id TO id;
        ALTER TABLE ${table} ALTER COLUMN id SET NOT NULL;
        ALTER TABLE ${table} ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY;
        ALTER TABLE ${table} ADD PRIMARY KEY (id);
        SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE(max(id), 1), count(*) > 0) FROM ${table}
      `)
    }

    await queryRunner.query(`
      ALTER TABLE business_reference_data_source ADD COLUMN next_row_ord integer NOT NULL DEFAULT 0;
      UPDATE business_reference_data_source s SET next_row_ord = row_order.next_ord
      FROM (
        SELECT source_id, max(ord) + 1 AS next_ord
        FROM business_reference_data_row GROUP BY source_id
      ) row_order
      WHERE s.id = row_order.source_id;

      ALTER TABLE business_reference_data_change_log
        ALTER COLUMN row_id TYPE varchar(36) USING row_id::text,
        ALTER COLUMN column_id TYPE varchar(36) USING column_id::text;

      DROP INDEX idx_business_reference_data_row_source_ord;
      CREATE UNIQUE INDEX idx_business_reference_data_row_source_ord ON business_reference_data_row (source_id, ord);
      COMMENT ON COLUMN business_reference_data_source.next_row_ord IS '下次分配的行序号，删行后不回退';
      COMMENT ON COLUMN business_reference_data_column.id IS '递增列编号，删除后不复用';
      COMMENT ON COLUMN business_reference_data_column.deleted IS '逻辑删除，行内保留对应的单元格值';
      COMMENT ON COLUMN business_reference_data_row.id IS '递增行编号';
      COMMENT ON COLUMN business_reference_data_row.ord IS '同一源内递增的行序号，删行留空号';
      COMMENT ON COLUMN business_reference_data_row.cells IS '以列编号的十进制字符串为键，保留已删列的值';
      COMMENT ON COLUMN business_reference_data_change_log.row_id IS '操作时记录的行编号或旧行 UUID';
      COMMENT ON COLUMN business_reference_data_change_log.column_id IS '操作时记录的列编号或旧列 UUID'
    `)
  }

  async down(): Promise<void> {
    throw new Error('回退请使用迁移前备份恢复原行列 UUID，并切回迁移前的应用代码')
  }
}
