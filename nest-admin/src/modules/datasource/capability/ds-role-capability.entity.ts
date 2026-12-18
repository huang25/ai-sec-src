import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 角色↔能力授权表。
 * 对应 deploy/sql/datasource-schema.sql v6 的 sys_ds_role_capability。
 *
 * - role_id：对应 sys_role.id（主键不可变）
 * - capability_code：对应 sys_ds_capability_config.capability_code
 * - 两列均刻意不加外键（与 sys_user_roles / sys_role_menus 一致），合法性由应用层写入校验
 */
@Entity({ name: 'sys_ds_role_capability' })
@Index('uq_sys_ds_role_capability_cap', ['roleId', 'capabilityCode'], { unique: true })
export class DsRoleCapabilityEntity extends CommonEntity {
  @Index('idx_sys_ds_role_capability_role')
  @Column({ name: 'role_id', type: 'int', comment: '角色主键（对应 sys_role.id），不加外键' })
  @ApiProperty({ description: '角色 ID' })
  roleId: number

  @Index('idx_sys_ds_role_capability_cap')
  @Column({ name: 'capability_code', type: 'varchar', length: 64, comment: '能力编码（对应 sys_ds_capability_config.capability_code），不加外键' })
  @ApiProperty({ description: '能力编码' })
  capabilityCode: string
}
