import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ReferenceRowCellsIndex1800100000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner) {
    await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_brd_row_live_cells ON business_reference_data_row USING gin (cells jsonb_path_ops) WHERE deleted = false')
  }

  async down(queryRunner: QueryRunner) {
    await queryRunner.query('DROP INDEX IF EXISTS idx_brd_row_live_cells')
  }
}
