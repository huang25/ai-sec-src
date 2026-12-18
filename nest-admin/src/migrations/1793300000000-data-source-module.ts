import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 数据源模块（ds_*）建表。
 *
 * 设计要点：
 * - 数据源 → 版本（一次整表导入一条，永不修改）→ 行（挂版本）
 * - 列挂在数据源上、id 永久稳定；版本列快照单独存，保证历史版本列顺序不变
 * - 行以 columnId 为键存 cells(jsonb)，业务键单独抽列并建索引供精确匹配
 * - 全部使用 Postgres 语法（旧的两个 MySQL 迁移不要复用）
 */
export class DataSourceModule1793300000000 implements MigrationInterface {
  name = 'DataSourceModule1793300000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_source (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(100) NOT NULL,
        description varchar(500) NOT NULL DEFAULT '',
        tags varchar(10)[] NOT NULL DEFAULT '{}',
        status varchar(16) NOT NULL DEFAULT 'active',
        business_key_column_id uuid,
        current_version_id uuid,
        row_count integer NOT NULL DEFAULT 0,
        column_count integer NOT NULL DEFAULT 0,
        version_count integer NOT NULL DEFAULT 0,
        ref_count integer NOT NULL DEFAULT 0,
        import_lock_at timestamptz,
        create_by integer NOT NULL DEFAULT 0,
        update_by integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted boolean NOT NULL DEFAULT false
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_source_name
      ON brd_source (name) WHERE deleted = false
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_source_version (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source_id uuid NOT NULL,
        version_no integer NOT NULL,
        import_mode varchar(16) NOT NULL,
        file_name varchar(400) NOT NULL,
        file_size integer NOT NULL DEFAULT 0,
        file_mime varchar(120) NOT NULL DEFAULT '',
        object_key varchar(1024) NOT NULL DEFAULT '',
        checksum varchar(64) NOT NULL DEFAULT '',
        row_count integer NOT NULL DEFAULT 0,
        column_count integer NOT NULL DEFAULT 0,
        summary jsonb,
        remark varchar(500) NOT NULL DEFAULT '',
        create_by integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_version_no
      ON brd_source_version (source_id, version_no)
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_column (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source_id uuid NOT NULL,
        label varchar(120) NOT NULL,
        label_key varchar(120) NOT NULL,
        aliases varchar(120)[] NOT NULL DEFAULT '{}',
        ord integer NOT NULL DEFAULT 0,
        active boolean NOT NULL DEFAULT true,
        present boolean NOT NULL DEFAULT true,
        first_version_no integer NOT NULL DEFAULT 1,
        create_by integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted boolean NOT NULL DEFAULT false
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_column_label
      ON brd_column (source_id, label_key) WHERE deleted = false
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_version_column (
        version_id uuid NOT NULL,
        column_id uuid NOT NULL,
        label varchar(120) NOT NULL,
        ord integer NOT NULL DEFAULT 0,
        PRIMARY KEY (version_id, column_id)
      )
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_row (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source_id uuid NOT NULL,
        version_id uuid NOT NULL,
        ord integer NOT NULL DEFAULT 0,
        business_key varchar(200) NOT NULL DEFAULT '',
        business_key_norm varchar(200) NOT NULL DEFAULT '',
        cells jsonb NOT NULL DEFAULT '{}',
        origin varchar(8) NOT NULL DEFAULT 'file',
        manual_columns varchar(64)[] NOT NULL DEFAULT '{}',
        row_status varchar(12) NOT NULL DEFAULT 'active',
        create_by integer NOT NULL DEFAULT 0,
        update_by integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted boolean NOT NULL DEFAULT false
      )
    `)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_brd_row_version_ord ON brd_row (version_id, ord)
    `)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_brd_row_source_key ON brd_row (source_id, business_key_norm)
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_change_log (
        id serial PRIMARY KEY,
        source_id uuid NOT NULL,
        version_id uuid,
        row_id uuid,
        column_id uuid,
        action varchar(32) NOT NULL,
        before jsonb,
        after jsonb,
        operator_id integer NOT NULL DEFAULT 0,
        operator_name varchar(64) NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_brd_change_source ON brd_change_log (source_id, created_at)
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_reference (
        id serial PRIMARY KEY,
        source_id uuid NOT NULL,
        row_id uuid,
        business_key varchar(200) NOT NULL DEFAULT '',
        ref_type varchar(40) NOT NULL,
        ref_id varchar(64) NOT NULL,
        ref_name varchar(200) NOT NULL DEFAULT '',
        create_by integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_reference
      ON brd_reference (source_id, ref_type, ref_id, business_key)
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS brd_tag (
        id serial PRIMARY KEY,
        tag varchar(10) NOT NULL,
        usage_count integer NOT NULL DEFAULT 0,
        last_used_at timestamptz,
        status varchar(12) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uk_brd_tag ON brd_tag (tag)
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS brd_tag`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_reference`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_change_log`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_row`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_version_column`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_column`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_source_version`)
    await queryRunner.query(`DROP TABLE IF EXISTS brd_source`)
  }
}
