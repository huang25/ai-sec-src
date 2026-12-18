import { MigrationInterface, QueryRunner } from 'typeorm'

export class InitData1707996695540 implements MigrationInterface {
  name = 'InitData1707996695540'

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [row] = await queryRunner.query("SELECT to_regclass('public.sys_user') AS table_name")
    if (!row.table_name)
      throw new Error('Initialize the database with docker/init-postgres.sh and init-sql first')
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
  }
}
