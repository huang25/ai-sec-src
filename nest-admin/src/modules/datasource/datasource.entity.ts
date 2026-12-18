import { ApiHideProperty, ApiProperty } from '@nestjs/swagger'
import { Exclude, Transform } from 'class-transformer'
import { Column, Entity, Index } from 'typeorm'

import { CompleteEntity } from '~/common/entity/common.entity'

/**
 * 数据源表：统一执行器的外部业务库连接信息（对应 deploy/sql/datasource-schema.sql v5）。
 * 密码不以明文落库：passwordEnc 为 AES-256-GCM 密文，passwordFingerprint 供列表展示比对。
 */
@Entity({ name: 'sys_datasource' })
export class DatasourceEntity extends CompleteEntity {
  @Index('uq_sys_datasource_code', { unique: true })
  @Column({ type: 'varchar', length: 64, comment: '数据源编码，唯一' })
  @ApiProperty({ description: '编码，全局唯一' })
  code: string

  @Column({ type: 'varchar', length: 128, comment: '数据源名称（展示）' })
  @ApiProperty({ description: '名称' })
  name: string

  @Column({ type: 'varchar', length: 16, default: 'active', comment: '状态：active / disabled，数据源整体启停' })
  @ApiProperty({ description: '状态：active / disabled', default: 'active' })
  status: string

  @Column({ name: 'db_type', type: 'varchar', length: 16, nullable: true, comment: '数据源类型（字典 datasource_type：mysql / postgres / oracle / dm）' })
  @ApiProperty({ description: '数据源类型，取值来自字典 datasource_type（mysql / postgres / oracle / dm）' })
  dbType: string

  @Column({ type: 'varchar', length: 255, nullable: true, comment: '主机' })
  @ApiProperty({ description: '主机' })
  host: string

  @Column({ type: 'int', nullable: true, comment: '端口' })
  @ApiProperty({ description: '端口' })
  port: number

  @Column({ name: 'db_name', type: 'varchar', length: 128, nullable: true, comment: '库名' })
  @ApiProperty({ description: '数据库名' })
  dbName: string

  @Column({ type: 'varchar', length: 128, nullable: true, comment: '连接账号（应为目标库只读账号）' })
  @ApiProperty({ description: '用户名' })
  username: string

  @ApiHideProperty()
  @Exclude()
  @Column({ name: 'password_enc', type: 'varchar', length: 512, nullable: true, select: false, comment: '加密后的口令（AES-256-GCM，密钥来自 DATASOURCE_SECRET_KEY，绝不明文存）' })
  passwordEnc: string

  @ApiHideProperty()
  @Exclude()
  @Column({ name: 'password_fingerprint', type: 'varchar', length: 32, nullable: true, select: false, comment: '密码指纹（sha256 前 32 位，仅用于前端比对展示）' })
  passwordFingerprint: string

  @Column({ name: 'read_write', type: 'varchar', length: 50, default: 'readonly', comment: '读写类型（字典 datasource_rw_mode），默认只读' })
  @ApiProperty({ description: '读写类型，取值来自字典 datasource_rw_mode（readonly/readwrite），默认 readonly', default: 'readonly' })
  readWrite: string

  @Column({ name: 'pool_max', type: 'int', default: 5, comment: '连接池上限（统一执行器按数据源缓存连接池）' })
  @ApiProperty({ description: '连接池上限', default: 5 })
  poolMax: number

  @Column({ type: 'varchar', length: 512, nullable: true, comment: '备注' })
  @ApiProperty({ description: '备注' })
  remark: string

  @Column({ name: 'last_test_at', type: 'timestamp', nullable: true, comment: '最近一次连接测试时间' })
  @ApiProperty({ description: '最近一次连接测试时间' })
  @Transform(({ value }) => (value ? value.toISOString?.() ?? value : null))
  lastTestAt: Date

  @Column({ name: 'last_test_status', type: 'varchar', length: 20, nullable: true, comment: '最近一次连接测试结果（success/failed）' })
  @ApiProperty({ description: '最近一次连接测试结果：success / failed，未测过为 null' })
  lastTestStatus: string

  @Column({ name: 'last_test_message', type: 'varchar', length: 255, nullable: true, comment: '最近一次连接测试信息' })
  @ApiProperty({ description: '最近一次连接测试信息' })
  lastTestMessage: string

  /** JDBC 展示串（不落库，由连接要素拼装） */
  @ApiProperty({ description: 'JDBC 展示地址' })
  get jdbcUrl(): string {
    if (!this.host)
      return ''
    if (this.dbType === 'mysql')
      return `jdbc:mysql://${this.host}:${this.port}/${this.dbName}`
    if (this.dbType === 'postgres')
      return `jdbc:postgresql://${this.host}:${this.port}/${this.dbName}`
    if (this.dbType === 'oracle')
      return `jdbc:oracle:thin:@//${this.host}:${this.port}/${this.dbName}`
    if (this.dbType === 'dm')
      return `jdbc:dm://${this.host}:${this.port}${this.dbName ? `/${this.dbName}` : ''}`
    return `${this.host}:${this.port}/${this.dbName}`
  }

  /** 前端契约字段：读写模式（对应 read_write 列） */
  @ApiProperty({ description: '读写模式：readonly / readwrite' })
  get accessMode(): string {
    return this.readWrite
  }

  /** 前端契约字段：是否启用（对应 status 列） */
  @ApiProperty({ description: '是否启用' })
  get enabled(): boolean {
    return this.status === 'active'
  }

  /** 前端契约字段：最近一次连接测试是否成功 */
  @ApiProperty({ description: '最近一次连接测试是否成功，未测过为 undefined' })
  get lastTestOk(): boolean | undefined {
    if (!this.lastTestStatus)
      return undefined
    return this.lastTestStatus === 'success'
  }
}
