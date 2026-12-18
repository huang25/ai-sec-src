import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 网盘文件业务元数据表 netdisk_file：
 * 记录文件/目录的上传人与上传时间，避免列表页逐个对象 statObject 读取 x-amz-meta。
 */
export class NetdiskFileMeta1792900000000 implements MigrationInterface {
  name = 'NetdiskFileMeta1792900000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS netdisk_file (
        id serial PRIMARY KEY,
        path varchar(512) NOT NULL,
        type varchar(10) NOT NULL,
        size bigint,
        uploader_id int,
        put_time timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uk_netdisk_file_path UNIQUE (path)
      )
    `)

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_netdisk_file_uploader
      ON netdisk_file (uploader_id)
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS netdisk_file`)
  }
}
