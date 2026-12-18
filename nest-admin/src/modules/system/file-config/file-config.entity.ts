import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 文件对外访问配置。
 *
 * 单行表：`singleton` 固定为 1 并加唯一索引，保证多实例并发初始化时也只产生一行。
 * 值为空时由 FileConfigService 回退到 env（MINIO_PUBLIC_DOMAIN / MINIO_BUCKET），
 * 因此升级后不配置也能保持原有行为。
 */
@Entity({ name: 'file_config' })
@Index('ux_file_config_singleton', ['singleton'], { unique: true })
export class FileConfigEntity extends CommonEntity {
  @Column({ type: 'smallint', default: 1, select: false })
  singleton: number

  @Column({ name: 'path_prefix', type: 'varchar', length: 64, default: '/files' })
  @ApiProperty({ description: '对外访问 path 前缀，如 /files' })
  pathPrefix: string

  @Column({ name: 'access_domain', type: 'varchar', length: 255, nullable: true })
  @ApiProperty({ description: '文件访问域名，可带协议与端口', required: false })
  accessDomain?: string | null

  @Column({ name: 'access_port', type: 'int', nullable: true })
  @ApiProperty({ description: '文件访问端口，域名已带端口时忽略', required: false })
  accessPort?: number | null

  @Column({ name: 'storage_root', type: 'varchar', length: 255, default: 'ai-sec' })
  @ApiProperty({ description: '存储根路径（对象存储桶名）' })
  storageRoot: string

  @Column({ name: 'public_base_url', type: 'varchar', length: 500, nullable: true })
  @ApiProperty({ description: '对外访问完整基础 URL，配置后优先于域名+端口+前缀拼接', required: false })
  publicBaseUrl?: string | null

  @Column({ name: 'cdn_base_url', type: 'varchar', length: 500, nullable: true })
  @ApiProperty({ description: 'CDN 加速地址（完整基础 URL）', required: false })
  cdnBaseUrl?: string | null
}
