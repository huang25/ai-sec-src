import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ReferenceDataColumnOrd1793800000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      LOCK TABLE business_reference_data_source, business_reference_data_row,
        business_reference_data_column IN ACCESS EXCLUSIVE MODE
    `)
    const [check] = await queryRunner.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM business_reference_data_column GROUP BY source_id, ord
          HAVING count(*) > 1 OR ord < 0
        ) AS invalid_ord,
        EXISTS (
          SELECT 1 FROM business_reference_data_source
          WHERE import_lock_at > now() - interval '10 minutes'
        ) AS active_write,
        to_regclass('uk_business_reference_data_column_ord') IS NOT NULL AS initialized
    `)
    if (check.invalid_ord)
      throw new Error('存在重复或负数的表内列序号，迁移已停止')
    if (check.initialized)
      return
    if (check.active_write)
      throw new Error('基础数据表仍有写入租约，请在写入结束后重试')

    const layouts = [
      {
        table: 'business_reference_data_column',
        indexes: ['business_reference_data_column_pkey', 'uk_business_reference_data_column_label'],
        comment: '业务基础数据当前列定义',
      },
      {
        table: 'business_reference_data_row',
        indexes: ['business_reference_data_row_pkey', 'idx_business_reference_data_row_source_live', 'idx_business_reference_data_row_source_ord'],
        comment: '业务基础数据当前行，cells 按表内列序号存储',
      },
    ]
    for (const { table, indexes } of layouts) {
      const [metadata] = await queryRunner.query(`
        SELECT c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
          AND c.relacl IS NULL AND NOT c.relrowsecurity AND c.relreplident = 'd'
          AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attacl IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal)
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype NOT IN ('p', 'c'))
          AND NOT EXISTS (SELECT 1 FROM pg_publication_rel p WHERE p.prrelid = c.oid)
          AND ARRAY(SELECT i.indexrelid::regclass::text FROM pg_index i
                    WHERE i.indrelid = c.oid ORDER BY i.indexrelid::regclass::text) = $2::text[]
          AS supported
        FROM pg_class c WHERE c.oid = $1::regclass
      `, [table, indexes])
      if (!metadata?.supported)
        throw new Error(`表 ${table} 存在需单独处理的索引、权限或触发器，迁移已停止`)
    }

    await queryRunner.query(`
      CREATE TEMP TABLE reference_data_ordinal_map ON COMMIT DROP AS
      SELECT source_id, jsonb_object_agg(id::text, ord::text) AS keys
      FROM business_reference_data_column GROUP BY source_id;
      CREATE UNIQUE INDEX ON reference_data_ordinal_map (source_id)
    `)
    const [keys] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM business_reference_data_row r LEFT JOIN reference_data_ordinal_map m USING (source_id)
        WHERE NOT (COALESCE(m.keys, '{}'::jsonb) ?& ARRAY(SELECT jsonb_object_keys(r.cells)))
           OR EXISTS (
             SELECT 1 FROM unnest(r.manual_columns) AS mark(id) WHERE m.keys ->> mark.id IS NULL
           )
      ) AS unmapped
    `)
    if (keys.unmapped)
      throw new Error('发现无法按数据源和列 ID 定位的单元格或编辑标记，迁移已停止')

    for (const { table } of layouts) {
      await queryRunner.query(`
        ALTER TABLE ${table} RENAME COLUMN id TO old_id;
        CREATE TABLE ${table}_layout (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          LIKE ${table} INCLUDING ALL EXCLUDING INDEXES EXCLUDING IDENTITY
        );
        ALTER TABLE ${table}_layout DROP COLUMN old_id
      `)
    }

    await queryRunner.query(`
      INSERT INTO business_reference_data_column_layout
        (id, source_id, label, label_key, aliases, ord, active, present, create_by, created_at, updated_at, deleted)
      OVERRIDING SYSTEM VALUE
      SELECT old_id, source_id, label, label_key, aliases, ord, active, present, create_by, created_at, updated_at, deleted
      FROM business_reference_data_column;

      INSERT INTO business_reference_data_row_layout
        (id, source_id, ord, cells, origin, manual_columns, create_by, update_by, created_at, updated_at, deleted)
      OVERRIDING SYSTEM VALUE
      SELECT r.old_id, r.source_id, r.ord,
        COALESCE((SELECT jsonb_object_agg(m.keys ->> cell.key, cell.value) FROM jsonb_each(r.cells) AS cell), '{}'::jsonb),
        r.origin,
        ARRAY(SELECT m.keys ->> mark.id FROM unnest(r.manual_columns) WITH ORDINALITY AS mark(id, position) ORDER BY mark.position),
        r.create_by, r.update_by, r.created_at, r.updated_at, r.deleted
      FROM business_reference_data_row r LEFT JOIN reference_data_ordinal_map m USING (source_id)
      ORDER BY r.source_id, r.ord
    `)

    for (const { table, comment } of layouts) {
      const [{ last_value: lastValue, is_called: isCalled }] = await queryRunner.query(
        `SELECT last_value::text, is_called FROM ${table}_id_seq`,
      )
      await queryRunner.query(
        'SELECT setval(pg_get_serial_sequence($1, \'id\'), $2::bigint, $3)',
        [`${table}_layout`, lastValue, isCalled],
      )
      // DROP 的默认 RESTRICT 会在存在外部依赖时使迁移回滚。
      await queryRunner.query(`
        DROP TABLE ${table};
        ALTER TABLE ${table}_layout RENAME TO ${table};
        ALTER TABLE ${table} RENAME CONSTRAINT ${table}_layout_pkey TO ${table}_pkey;
        ALTER SEQUENCE ${table}_layout_id_seq RENAME TO ${table}_id_seq;
        COMMENT ON TABLE ${table} IS '${comment}';
        COMMENT ON COLUMN ${table}.id IS '业务基础数据记录的递增主键'
      `)
    }

    await queryRunner.query(`
      CREATE UNIQUE INDEX uk_business_reference_data_column_label
        ON business_reference_data_column (source_id, label_key) WHERE deleted = false;
      CREATE UNIQUE INDEX uk_business_reference_data_column_ord
        ON business_reference_data_column (source_id, ord);
      CREATE UNIQUE INDEX idx_business_reference_data_row_source_ord
        ON business_reference_data_row (source_id, ord);
      CREATE INDEX idx_business_reference_data_row_source_live
        ON business_reference_data_row (source_id) WHERE deleted = false;
      COMMENT ON COLUMN business_reference_data_column.ord IS '从 0 开始的表内列序号，隐藏或删除后保留';
      COMMENT ON COLUMN business_reference_data_row.cells IS '以同一数据源的列序号为键，保留已删列的值';
      COMMENT ON COLUMN business_reference_data_row.manual_columns IS '人工填写过的表内列序号';
      ANALYZE business_reference_data_column;
      ANALYZE business_reference_data_row
    `)
  }

  async down(): Promise<void> {
    throw new Error('请通过迁移前备份恢复原存储键和字段布局，并切回对应版本的应用代码')
  }
}
