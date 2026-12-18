import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

import { DeptEntity } from '../system/dept/dept.entity'

import { UserEntity } from './user.entity'

/**
 * 审计人员部门级审计范围（操作日志数据权限优化）
 *
 * 记录审计人员被授权查看哪些部门的操作日志。
 * 审计人员查询操作日志时，仅返回授权部门下用户的记录。
 */
@Entity({ name: 'sys_audit_dept_scope' })
@Unique('uk_auditor_dept', ['auditorId', 'deptId'])
@Index('idx_audit_dept_scope_auditor', ['auditorId'])
export class AuditDeptScopeEntity extends CommonEntity {
  @ApiProperty({ description: '审计人员用户 ID' })
  @Column({ type: 'int', name: 'auditor_id' })
  auditorId: number

  @ApiProperty({ description: '授权审计的部门 ID' })
  @Column({ type: 'int', name: 'dept_id' })
  deptId: number

  @ApiProperty({ description: '状态：1=启用 0=停用', default: 1 })
  @Column({ type: 'smallint', default: 1 })
  status: number

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'auditor_id' })
  auditor: UserEntity

  @ManyToOne(() => DeptEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'dept_id' })
  dept: DeptEntity
}
