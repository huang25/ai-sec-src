import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  Query,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiResult } from '~/common/decorators/api-result.decorator'
import { IdParam } from '~/common/decorators/id-param.decorator'
import { CreatorPipe } from '~/common/pipes/creator.pipe'
import { UpdaterPipe } from '~/common/pipes/updater.pipe'

import { Pagination } from '~/helper/paginate/pagination'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'

import { DatasourceDto, DatasourceQueryDto, DatasourceUpdateDto } from './datasource.dto'
import { DatasourceEntity } from './datasource.entity'
import { DatasourceService, TestConnectionResult } from './datasource.service'

// 权限码与「系统管理 › 数据源管理」菜单保持一致（sys_menu.permission 前缀 system:data-source）
export const permissions = definePermission('system:data-source', {
  LIST: 'list',
  CREATE: 'create',
  READ: 'read',
  UPDATE: 'update',
  DELETE: 'delete',
  TEST: 'test',
} as const)

@ApiTags('Business - 数据源管理')
@Controller('system/data-source')
export class DatasourceController {
  constructor(private readonly datasourceService: DatasourceService) {}

  @Get()
  @ApiOperation({ summary: '获取数据源列表（分页）' })
  @ApiResult({ type: [DatasourceEntity], isPage: true })
  @Perm(permissions.LIST)
  async list(@Query() dto: DatasourceQueryDto): Promise<Pagination<DatasourceEntity>> {
    return this.datasourceService.list(dto)
  }

  @Get(':id')
  @ApiOperation({ summary: '获取数据源详情' })
  @ApiResult({ type: DatasourceEntity })
  @Perm(permissions.READ)
  async info(@IdParam() id: number): Promise<DatasourceEntity> {
    return this.datasourceService.detailVo(id)
  }

  @Post()
  @ApiOperation({ summary: '创建数据源' })
  @Perm(permissions.CREATE)
  async create(@Body(CreatorPipe) dto: DatasourceDto): Promise<void> {
    await this.datasourceService.create(dto)
  }

  @Put(':id')
  @ApiOperation({ summary: '更新数据源（密码留空则保持不变）' })
  @Perm(permissions.UPDATE)
  async update(@IdParam() id: number, @Body(UpdaterPipe) dto: DatasourceUpdateDto): Promise<void> {
    await this.datasourceService.update(id, dto)
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除数据源' })
  @Perm(permissions.DELETE)
  async delete(@IdParam() id: number): Promise<void> {
    await this.datasourceService.delete(id)
  }

  @Post(':id/test')
  @ApiOperation({ summary: '连接测试：建立临时连接执行 SELECT 1，并记录测试结果' })
  @Perm(permissions.TEST)
  async test(@IdParam() id: number): Promise<TestConnectionResult> {
    return this.datasourceService.testConnection(id)
  }
}
