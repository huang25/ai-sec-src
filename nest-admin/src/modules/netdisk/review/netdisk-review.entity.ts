import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 待审核文件。
 *
 * 普通用户上传后记录目标位置，审核中由团队文件列表过滤；审核通过后解除隐藏。
 * 上传人用于本人记录范围判断，不自动授予团队目录操作权限。
 */
@Entity({ name: 'netdisk_file_review' })
@Index('idx_netdisk_review_status', ['status'])
export class NetdiskReviewEntity extends CommonEntity {
  @Column({ type: 'varchar', length: 255, comment: '文件名称' })
  @ApiProperty({ description: '文件名称' })
  name: string

  @Column({ name: 'target_path', type: 'varchar', length: 512, default: '', comment: '审核通过后的目标目录' })
  @ApiProperty({ description: '审核通过后的目标目录' })
  targetPath: string

  @Column({ name: 'review_key', type: 'varchar', length: 1024, comment: '暂存对象 key' })
  @ApiProperty({ description: '暂存对象 key' })
  reviewKey: string

  @Column({ type: 'bigint', nullable: true, comment: '文件大小（byte）' })
  @ApiProperty({ description: '文件大小（byte）' })
  size?: string

  @Column({ name: 'mime_type', type: 'varchar', length: 255, nullable: true, comment: 'mime-type' })
  @ApiProperty({ description: 'mime-type' })
  mimeType?: string

  @Column({ name: 'uploader_id', type: 'int', comment: '上传人用户ID' })
  @ApiProperty({ description: '上传人用户ID' })
  uploaderId: number

  @Column({ type: 'varchar', length: 20, default: 'pending', comment: 'pending | approved | rejected' })
  @ApiProperty({ description: '审核状态', enum: ['pending', 'approved', 'rejected'] })
  status: string

  @Column({ name: 'reviewer_id', type: 'int', nullable: true, comment: '审核人用户ID' })
  @ApiProperty({ description: '审核人用户ID' })
  reviewerId?: number

  @Column({ name: 'review_remark', type: 'varchar', length: 255, nullable: true, comment: '审核意见' })
  @ApiProperty({ description: '审核意见' })
  remark?: string

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true, comment: '审核时间' })
  @ApiProperty({ description: '审核时间' })
  reviewedAt?: Date
}
