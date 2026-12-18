import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index, Unique } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 文件/文件夹级别的角色权限（数据级 ACL）
 * path 为对象存储中的相对路径，目录以 / 结尾
 */
@Entity({ name: 'netdisk_file_permission' })
@Unique(['path', 'type', 'roleId'])
export class FilePermissionEntity extends CommonEntity {
  @Column({ type: 'varchar', length: 512, comment: '文件或目录相对路径' })
  @Index('idx_netdisk_perm_path')
  @ApiProperty({ description: '文件或目录相对路径' })
  path: string

  @Column({ type: 'varchar', length: 10, comment: 'file | dir' })
  @ApiProperty({ description: '对象类型', enum: ['file', 'dir'] })
  type: string

  @Column({ name: 'role_id', type: 'int', comment: '角色ID' })
  @ApiProperty({ description: '角色ID' })
  roleId: number

  @Column({ name: 'can_read', type: 'boolean', default: false, comment: '查看' })
  @ApiProperty({ description: '查看' })
  canRead: boolean

  @Column({ name: 'can_update', type: 'boolean', default: false, comment: '编辑' })
  @ApiProperty({ description: '编辑' })
  canUpdate: boolean

  @Column({ name: 'can_delete', type: 'boolean', default: false, comment: '删除' })
  @ApiProperty({ description: '删除' })
  canDelete: boolean

  @Column({ name: 'can_move', type: 'boolean', default: false, comment: '移动' })
  @ApiProperty({ description: '移动' })
  canMove: boolean
}
