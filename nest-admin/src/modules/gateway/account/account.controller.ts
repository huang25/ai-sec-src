import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { Idempotence } from '~/common/decorators/idempotence.decorator'
import { AllowAnon } from '~/modules/auth/decorators/allow-anon.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { GwQuotaService } from '../quota/quota.service'
import { GwAccountListDto, GwEmployeeListDto, QuotaAdjustDto, QuotaBatchAdjustDto, QuotaJournalDto } from './account.dto'
import { GwAccountService } from './account.service'

export const gwAccountPermissions = definePermission('gw:account', {
  VIEW: 'view',
} as const)

export const gwQuotaPermissions = definePermission('gw:quota', {
  VIEW: 'view',
  ADJUST: 'adjust',
} as const)

@ApiTags('Gateway - 模型网关·账户与额度')
@Controller()
export class GwAccountController {
  constructor(
    private readonly accountService: GwAccountService,
    private readonly quotaService: GwQuotaService,
  ) {}

  // ---------------- 管理侧 ----------------

  @Get('accounts')
  @ApiOperation({ summary: 'Q3 账户列表（映射台账）' })
  @Perm(gwAccountPermissions.VIEW)
  async list(@Query() dto: GwAccountListDto) {
    return await this.accountService.list(dto)
  }

  @Get('employees')
  @ApiOperation({ summary: '员工模型与额度列表' })
  @Perm(gwAccountPermissions.VIEW)
  async employees(@Query() dto: GwEmployeeListDto) {
    return await this.accountService.employeeList(dto)
  }

  @Get('accounts/:userId')
  @ApiOperation({ summary: 'Q3 账户详情（余额/消耗实时转调 new-api）' })
  @Perm(gwAccountPermissions.VIEW)
  async detail(@Param('userId', ParseIntPipe) userId: number) {
    return await this.accountService.getAccountDetail(userId)
  }

  // 建户无手动入口：平台用户创建/注册事件自动触发（UserEventListener），
  // 失败恢复由 account-reconcile 对账任务自动重试，不设人工同步接口。

  @Post('quota/users/:userId/adjust')
  @ApiOperation({ summary: 'Q4 额度调整（add/subtract/override，幂等键防重）' })
  @Perm(gwQuotaPermissions.ADJUST)
  @Idempotence({ expired: 120 })
  async adjust(
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: QuotaAdjustDto,
    @AuthUser('uid') operatorId: number,
  ) {
    return await this.quotaService.adjust(userId, dto.mode, dto.value, operatorId, dto.reason)
  }

  @Post('quota/batch-adjust')
  @ApiOperation({ summary: '批量额度调整，逐用户记录审计与结果' })
  @Perm(gwQuotaPermissions.ADJUST)
  @Idempotence({ expired: 120 })
  async batchAdjust(
    @Body() dto: QuotaBatchAdjustDto,
    @AuthUser('uid') operatorId: number,
  ) {
    return await this.quotaService.batchAdjust(dto.user_ids, dto.mode, Math.round(dto.amount_yuan * 500000), operatorId, dto.reason)
  }

  @Get('quota/users/:userId/journal')
  @ApiOperation({ summary: 'Q5 调整流水（转调 new-api type=1 日志）' })
  @Perm(gwQuotaPermissions.VIEW)
  async journal(
    @Param('userId', ParseIntPipe) userId: number,
    @Query() dto: QuotaJournalDto,
  ) {
    return await this.quotaService.journal(userId, dto)
  }

  @Get('quota/journal')
  @ApiOperation({ summary: '管理员额度调整记录汇总' })
  @Perm(gwQuotaPermissions.VIEW)
  async journalAll(@Query() dto: QuotaJournalDto) {
    return await this.quotaService.journalAll(dto)
  }

  // ---------------- 个人侧 ----------------

  @Get('quota/self')
  @ApiOperation({ summary: 'Q3 我的余额与消耗' })
  @AllowAnon()
  async myQuota(@AuthUser('uid') uid: number) {
    return await this.quotaService.getUserQuota(uid)
  }

  @Get('quota/journal/self')
  @ApiOperation({ summary: 'Q5 我的调整流水' })
  @AllowAnon()
  async myJournal(@AuthUser('uid') uid: number, @Query() dto: QuotaJournalDto) {
    return await this.quotaService.journal(uid, dto)
  }

  @Get('usage/self')
  @ApiOperation({ summary: 'Q6 我的用量聚合' })
  @AllowAnon()
  async myUsage(@AuthUser('uid') uid: number, @Query('days') days?: string) {
    const d = days ? Math.min(Math.max(Number(days) || 7, 1), 31) : 7
    return await this.quotaService.myUsage(uid, d)
  }
}
