import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ReferenceDataRowHistory1793900000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS business_reference_data_row_history (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        source_id uuid NOT NULL,
        row_id bigint NOT NULL,
        ord integer NOT NULL,
        cells jsonb NOT NULL,
        origin varchar(8) NOT NULL,
        manual_columns varchar(64)[] NOT NULL,
        create_by integer NOT NULL,
        update_by integer NOT NULL,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        archived_at timestamptz NOT NULL DEFAULT statement_timestamp(),
        archived_by integer NOT NULL,
        reason varchar(12) NOT NULL CHECK (reason IN ('delete', 'reimport', 'restore')),
        batch_id uuid NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_business_reference_data_history_source_time
        ON business_reference_data_row_history (source_id, archived_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_business_reference_data_history_batch_ord
        ON business_reference_data_row_history (source_id, batch_id, ord);
      COMMENT ON TABLE business_reference_data_row_history IS '归档的业务基础数据行，仅供管理端回查和恢复';

      LOCK TABLE business_reference_data_source, business_reference_data_row IN SHARE ROW EXCLUSIVE MODE;
      WITH moved AS (
        DELETE FROM business_reference_data_row WHERE deleted RETURNING *
      )
      INSERT INTO business_reference_data_row_history
        (source_id, row_id, ord, cells, origin, manual_columns, create_by, update_by, created_at,
         updated_at, archived_at, archived_by, reason, batch_id)
      SELECT source_id, id, ord, cells, origin, manual_columns, create_by, update_by, created_at,
        updated_at, updated_at, update_by, 'delete', gen_random_uuid()
      FROM moved;

      WITH maxima AS (
        SELECT source_id, max(ord) + 1 AS next_ord
        FROM (
          SELECT source_id, max(ord) AS ord FROM business_reference_data_row GROUP BY source_id
          UNION ALL
          SELECT source_id, max(ord) AS ord FROM business_reference_data_row_history GROUP BY source_id
        ) watermarks GROUP BY source_id
      )
      UPDATE business_reference_data_source s SET next_row_ord = m.next_ord
      FROM maxima m WHERE s.id = m.source_id AND s.next_row_ord < m.next_ord
    `)
  }

  async down(): Promise<void> {
    throw new Error('回退前请保全行历史和当前数据，按部署备份恢复')
  }
}
