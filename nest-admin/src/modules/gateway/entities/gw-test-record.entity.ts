import { ApiProperty } from '@nestjs/swagger'
import { Column, Entity, Index } from 'typeorm'

import { CommonEntity } from '~/common/entity/common.entity'

/**
 * 渠道深度测试记录（详设 3.4-5）
 *
 * 五项：connectivity|chat|stream|usage|tools，异步执行结果落台账。
 */
@Entity({ name: 'gw_test_records' })
@Index('idx_gw_test_channel', ['channelId', 'testedAt'])
export class GwTestRecordEntity extends CommonEntity {
  @ApiProperty({ description: '渠道 id（new-api channels.id）' })
  @Column({ type: 'int', name: 'channel_id' })
  channelId: number

  /** connectivity|chat|stream|usage|tools|full */
  @ApiProperty({ description: '测试类型' })
  @Column({ name: 'test_type', length: 32 })
  testType: string

  /** pass|fail|skipped */
  @ApiProperty({ description: '结果：pass|fail|skipped' })
  @Column()
  result: 'pass' | 'fail' | 'skipped'

  @ApiProperty({ description: '耗时 ms', required: false })
  @Column({ name: 'latency_ms', nullable: true, type: 'int' })
  latencyMs: number

  @ApiProperty({ description: '明细（错误信息/响应摘要）', required: false })
  @Column({ type: 'jsonb', nullable: true })
  detail: Record<string, any>

  @ApiProperty({ description: '测试操作人（平台用户 id）' })
  @Column({ type: 'int', name: 'tested_by' })
  testedBy: number

  @ApiProperty({ description: '测试时间' })
  @Column({ name: 'tested_at', type: 'timestamptz', default: () => 'now()' })
  testedAt: Date
}
