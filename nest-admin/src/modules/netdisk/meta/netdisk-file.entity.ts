import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index, Unique } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 网盘文件业务元数据（上传人 / 上传时间等）。
 *
 * S3/MinIO 的 listObjects 不返回自定义 x-amz-meta-*，逐对象 statObject 在列表页代价过高，
 * 因此在上传、创建目录、复制、移动、重命名、删除时同步落库，列表按 path 批量查询。
 * path 为桶内相对路径：文件 a/b.txt，目录 a/b/。
 */
@Entity({ name: 'netdisk_file' })
@Unique(['path'])
export class NetdiskFileEntity extends CommonEntity {
  @Column({ type: 'varchar', length: 512, comment: '文件或目录相对路径，目录以 / 结尾' })
  @ApiProperty({ description: '文件或目录相对路径' })
  path: string

  @Column({ type: 'varchar', length: 10, comment: 'file | dir' })
  @ApiProperty({ description: '对象类型', enum: ['file', 'dir'] })
  type: string

  @Column({ type: 'bigint', nullable: true, comment: '文件大小（byte）' })
  @ApiProperty({ description: '文件大小（byte）' })
  size?: string

  @Column({ name: 'uploader_id', type: 'int', nullable: true, comment: '上传人用户ID' })
  @Index('idx_netdisk_file_uploader')
  @ApiProperty({ description: '上传人用户ID' })
  uploaderId?: number

  @Column({ name: 'put_time', type: 'timestamptz', nullable: true, comment: '上传时间' })
  @ApiProperty({ description: '上传时间' })
  putTime?: Date
}
