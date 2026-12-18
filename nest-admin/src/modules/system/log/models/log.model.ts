import { ApiProperty } from '@nestjs/swagger'

export class LoginLogInfo {
  @ApiProperty({ description: '日志编号' })
  id: number

  @ApiProperty({ description: '登录ip', example: '1.1.1.1' })
  ip: string

  @ApiProperty({ description: '登录地址' })
  address: string

  @ApiProperty({ description: '系统', example: 'Windows 10' })
  os: string

  @ApiProperty({ description: '浏览器', example: 'Chrome' })
  browser: string

  @ApiProperty({ description: '登录用户名', example: 'admin' })
  username: string

  @ApiProperty({ description: '登录时间', example: '2023-12-22 16:46:20.333843' })
  time: string
}

export class TaskLogInfo {
  @ApiProperty({ description: '日志编号' })
  id: number

  @ApiProperty({ description: '任务编号' })
  taskId: number

  @ApiProperty({ description: '任务名称' })
  name: string

  @ApiProperty({ description: '创建时间' })
  createdAt: string

  @ApiProperty({ description: '耗时' })
  consumeTime: number

  @ApiProperty({ description: '执行信息' })
  detail: string

  @ApiProperty({ description: '任务执行状态' })
  status: number
}

export class OperationLogInfo {
  @ApiProperty({ description: '日志编号' })
  id: number

  @ApiProperty({ description: '日志来源：platform/business/system' })
  source: string

  @ApiProperty({ description: '操作者用户 ID' })
  operatorId: number

  @ApiProperty({ description: '操作者用户名' })
  operatorName: string

  @ApiProperty({ description: '业务所属用户 ID' })
  targetUserId: number

  @ApiProperty({ description: '业务所属用户名' })
  targetUserName: string

  @ApiProperty({ description: '操作模块' })
  module: string

  @ApiProperty({ description: '操作动作' })
  action: string

  @ApiProperty({ description: '操作对象类型' })
  targetType: string

  @ApiProperty({ description: '操作对象 ID' })
  targetId: string

  @ApiProperty({ description: '操作对象名称' })
  targetName: string

  @ApiProperty({ description: '变更摘要' })
  summary: string

  @ApiProperty({ description: '变更详情' })
  detail: Record<string, any>

  @ApiProperty({ description: '操作结果' })
  result: string

  @ApiProperty({ description: '失败原因' })
  errorMsg: string

  @ApiProperty({ description: '操作 IP' })
  ip: string

  @ApiProperty({ description: 'User-Agent' })
  ua: string

  @ApiProperty({ description: '请求标识' })
  requestId: string

  @ApiProperty({ description: '事件唯一标识（业务事件幂等去重）' })
  eventId: string

  @ApiProperty({ description: '关联任务标识' })
  taskId: string

  @ApiProperty({ description: '创建时间' })
  createdAt: string
}
