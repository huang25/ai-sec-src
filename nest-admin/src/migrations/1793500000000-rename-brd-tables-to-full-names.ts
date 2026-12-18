import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 表名去缩写：brd_* → business_reference_data_*（2026-11-19）。
 *
 * 背景：库表名统一用业务全名，`brd` 既不是通用约定，模块名本身又最容易变，
 * 缩写前缀反而比全名更不稳定。MCP 工具名（business_reference_data_schema / business_reference_data_lookup_codes / business_reference_data_rows）
 * 属于对外契约，不在本次改动范围内。
 *
 * 只改元数据（表、索引、序列名），不动数据与主键约束名（TypeORM 生成的 PK_<hash> 不含 brd）。
 * 幂等：按 pg_class 判断是否存在，可重复执行。
 */
const TABLE_RENAMES: Array<[string, string]> = [
  ['brd_source', 'business_reference_data_source'],
  ['brd_source_version', 'business_reference_data_source_version'],
  ['brd_column', 'business_reference_data_column'],
  ['brd_version_column', 'business_reference_data_version_column'],
  ['brd_row', 'business_reference_data_row'],
  ['brd_change_log', 'business_reference_data_change_log'],
  ['brd_reference', 'business_reference_data_reference'],
  ['brd_tag', 'business_reference_data_tag'],
]

const INDEX_RENAMES: Array<[string, string]> = [
  ['uk_brd_source_name', 'uk_business_reference_data_source_name'],
  ['uk_brd_version_no', 'uk_business_reference_data_version_no'],
  ['uk_brd_column_label', 'uk_business_reference_data_column_label'],
  ['idx_brd_row_version_ord', 'idx_business_reference_data_row_version_ord'],
  ['idx_brd_row_source_version', 'idx_business_reference_data_row_source_version'],
  ['idx_brd_change_source', 'idx_business_reference_data_change_source'],
  ['uk_brd_reference', 'uk_business_reference_data_reference'],
  ['uk_brd_reference_target', 'uk_business_reference_data_reference_target'],
  ['uk_brd_tag', 'uk_business_reference_data_tag'],
]

const SEQUENCE_RENAMES: Array<[string, string]> = [
  ['brd_change_log_id_seq', 'business_reference_data_change_log_id_seq'],
  ['brd_reference_id_seq', 'business_reference_data_reference_id_seq'],
  ['brd_tag_id_seq', 'business_reference_data_tag_id_seq'],
]

export class RenameBrdTablesToFullNames1793500000000 implements MigrationInterface {
  name = 'RenameBrdTablesToFullNames1793500000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const [from, to] of TABLE_RENAMES)
      await this.renameIfExists(queryRunner, 'r', from, to)
    for (const [from, to] of INDEX_RENAMES)
      await this.renameIfExists(queryRunner, 'i', from, to)
    for (const [from, to] of SEQUENCE_RENAMES)
      await this.renameIfExists(queryRunner, 'S', from, to)

    // 注释文本里写到的旧表名不会随改名更新，刷成新名（幂等）
    await queryRunner.query(`COMMENT ON TABLE business_reference_data_column IS '列定义：挂在表上、id 永久稳定（business_reference_data_row.cells 的键即此 id）；历史版本的列名与顺序由 business_reference_data_version_column 快照'`)
    await queryRunner.query(`COMMENT ON COLUMN business_reference_data_column.id IS '列 id；business_reference_data_row.cells 的键，删除后不复用'`)
    await queryRunner.query(`COMMENT ON COLUMN business_reference_data_version_column.column_id IS '列 id，指向 business_reference_data_column'`)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const [from, to] of SEQUENCE_RENAMES)
      await this.renameIfExists(queryRunner, 'S', to, from)
    for (const [from, to] of INDEX_RENAMES)
      await this.renameIfExists(queryRunner, 'i', to, from)
    for (const [from, to] of TABLE_RENAMES)
      await this.renameIfExists(queryRunner, 'r', to, from)
  }

  /** 目标名不存在且源名存在时才改名，保证可重复执行 */
  private async renameIfExists(queryRunner: QueryRunner, relkind: 'r' | 'i' | 'S', from: string, to: string) {
    const [{ from_exists: fromExists, to_exists: toExists }] = await queryRunner.query(
      `SELECT to_regclass($1)::text IS NOT NULL AS from_exists,
              to_regclass($2)::text IS NOT NULL AS to_exists`,
      [`public.${from}`, `public.${to}`],
    )
    if (!fromExists || toExists)
      return

    if (relkind === 'r')
      await queryRunner.query(`ALTER TABLE public."${from}" RENAME TO "${to}"`)
    else if (relkind === 'i')
      await queryRunner.query(`ALTER INDEX public."${from}" RENAME TO "${to}"`)
    else
      await queryRunner.query(`ALTER SEQUENCE public."${from}" RENAME TO "${to}"`)
  }
}
