import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'

import { Public } from '~/modules/auth/decorators/public.decorator'

import { BusinessReferenceDataInternalGuard } from './business-reference-data-internal.guard'
import { QueryRowsDto } from './dto/business-reference-data.dto'
import { ReferenceQueryService } from './services/query.service'

/** 按最新有效行列提供服务间只读查询。 */
@ApiTags('System - 基础数据表（内部）')
@Controller('system/business-reference-data/internal')
@Public()
@SkipThrottle()
@UseGuards(BusinessReferenceDataInternalGuard)
export class BusinessReferenceDataInternalController {
  constructor(
    private readonly query: ReferenceQueryService,
  ) {}

  @Get('sources/:id')
  @ApiOperation({ summary: '基础数据表元数据 + 有效列定义' })
  source(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.query.publicSource(id)
  }

  @Get('sources/:id/rows')
  @ApiOperation({ summary: '分页读取数据行（按有效列投影，过滤已删除）' })
  rows(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.query.publicRowsPage(id, Number(page) || 1, Number(pageSize) || 50)
  }

  @Post('sources/:id/rows/query')
  @ApiOperation({ summary: '按列值查询（多列 AND；条件为空则返回全部；仅允许有效列）' })
  queryRows(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: QueryRowsDto) {
    return this.query.publicRowsByFilters(
      id,
      (dto.filters ?? []).map(item => ({ columnId: item.columnId, value: item.value ?? '' })),
      Number(dto.page) || 1,
      Number(dto.pageSize) || 50,
    )
  }
}
