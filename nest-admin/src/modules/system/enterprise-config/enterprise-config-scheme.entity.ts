import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

@Entity({ name: 'sys_enterprise_config_scheme' })
export class EnterpriseConfigSchemeEntity extends CommonEntity {
  @Column({ type: 'varchar', length: 50 })
  @ApiProperty({ description: '方案名称' })
  name: string

  @Column({ type: 'text', name: 'config_json' })
  @ApiProperty({ description: '配置 JSON（EnterpriseConfig）' })
  configJson: string

  @Column({ type: 'boolean', name: 'is_active', default: false })
  @ApiProperty({ description: '是否当前激活方案' })
  isActive: boolean

  @Column({ type: 'boolean', name: 'is_builtin', default: false })
  @ApiProperty({ description: '是否内置默认方案（不可编辑、不可删除）' })
  isBuiltin: boolean
}
