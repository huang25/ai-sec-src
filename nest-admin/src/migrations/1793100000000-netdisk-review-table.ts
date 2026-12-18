import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 文件审核记录表 netdisk_file_review。
 *
 * 普通用户上传的文件仍然直接写入目标目录（对象存储正式路径），
 * 只是团队文件列表会把 status=pending 的记录过滤掉，管理员通过后才展示。
 * review_key 保存对象在存储桶中的完整 key，驳回时用于删除对象。
 */
export class NetdiskReviewTable1793100000000 implements MigrationInterface {
  name = 'NetdiskReviewTable1793100000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS netdisk_file_review (
        id serial PRIMARY KEY,
        name varchar(255) NOT NULL,
        target_path varchar(512) NOT NULL DEFAULT '',
        review_key varchar(1024) NOT NULL,
        size bigint,
        mime_type varchar(255),
        uploader_id int NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'pending',
        reviewer_id int,
        review_remark varchar(255),
        reviewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `)

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_netdisk_review_status
      ON netdisk_file_review (status)
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS netdisk_file_review`)
  }
}
