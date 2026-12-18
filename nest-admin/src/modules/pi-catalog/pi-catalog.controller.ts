import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common'
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import { FastifyRequest } from 'fastify'
import { ApiSecurityAuth } from '~/common/decorators/swagger.decorator'
import { AllowAnon } from '~/modules/auth/decorators/allow-anon.decorator'
import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'
import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { PiScopeService } from '~/modules/pi-workflows/pi-scope.service'
import { CreatePiExtSystemDto, UpdatePiExtSystemDto } from './pi-ext-system.dto'
import { PiExtSystemService } from './pi-ext-system.service'
import { CreatePiMcpServerDto, UpdatePiMcpServerDto } from './pi-mcp.dto'
import { PiMcpService } from './pi-mcp.service'
import { CreatePiSecretDto, UpdatePiSecretDto } from './pi-secret.dto'
import { PiSecretService } from './pi-secret.service'
import { UpdatePiSkillDto } from './pi-skill.dto'
import { PiSkillService } from './pi-skill.service'

export const piCatalogPermissions = definePermission('pi-catalog', ['view', 'manage'] as const)

@ApiTags('PI 能力 - 凭据')
@ApiSecurityAuth()
@Controller('pi-catalog/secrets')
export class PiSecretController {
  constructor(private readonly service: PiSecretService, private readonly scopes: PiScopeService) {}

  @Get()
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: '凭据列表（只返回指纹）' })
  async list(@AuthUser('uid') userId: number) {
    return this.service.list((await this.scopes.resolve(userId)).tenantId)
  }

  @Post()
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '登记凭据' })
  async create(@Body() dto: CreatePiSecretDto, @AuthUser('uid') userId: number) {
    return this.service.create(dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Patch(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '更新凭据（value 留空表示不轮换）' })
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePiSecretDto, @AuthUser('uid') userId: number) {
    return this.service.update(id, dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Delete(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '删除凭据' })
  async remove(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    await this.service.remove(id, (await this.scopes.resolve(userId)).tenantId)
  }
}

@ApiTags('PI 能力 - 技能')
@ApiSecurityAuth()
@Controller('pi-catalog/skills')
export class PiSkillController {
  constructor(private readonly service: PiSkillService, private readonly scopes: PiScopeService) {}

  @Get()
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: '技能列表' })
  async list(
    @AuthUser('uid') userId: number,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('keyword') keyword?: string,
  ) {
    const { tenantId } = await this.scopes.resolve(userId)
    // 无 page 时保持全量数组，兼容发布表单等只需要名称列表的调用方。
    if (page === undefined)
      return this.service.list(tenantId)
    return this.service.paginate(tenantId, Number(page), Number(pageSize) || 10, keyword)
  }

  @Get(':id')
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: '技能详情（含 SKILL.md 正文）' })
  async detail(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.detail(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Post('upload')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传技能压缩包（zip，包内需含 SKILL.md）' })
  async upload(@Req() req: FastifyRequest, @Query('code') code: string | undefined, @AuthUser('uid') userId: number) {
    if (!req.isMultipart())
      throw new BadRequestException('上传请求必须是 multipart/form-data')
    const file = await req.file()
    if (!file)
      throw new BadRequestException('请选择要上传的 zip 技能包')
    if (file.filename && !/\.zip$/i.test(file.filename))
      throw new BadRequestException('只支持 .zip 格式的技能包')

    let buffer: Buffer
    try {
      buffer = await file.toBuffer()
    }
    catch {
      throw new BadRequestException('技能包超过 6MB 上传上限')
    }
    return this.service.importArchive(
      { buffer, filename: file.filename ?? '', code },
      (await this.scopes.resolve(userId)).tenantId,
      userId,
    )
  }

  @Patch(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '更新技能元数据（内容通过重新上传压缩包变更）' })
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePiSkillDto, @AuthUser('uid') userId: number) {
    return this.service.update(id, dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Delete(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '删除技能（被工作流引用时拒绝）' })
  async remove(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    await this.service.remove(id, (await this.scopes.resolve(userId)).tenantId)
  }
}

@ApiTags('PI 能力 - MCP 服务')
@ApiSecurityAuth()
@Controller('pi-catalog/mcp-servers')
export class PiMcpController {
  constructor(private readonly service: PiMcpService, private readonly scopes: PiScopeService) {}

  @Get()
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: 'MCP 服务列表' })
  async list(
    @AuthUser('uid') userId: number,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('keyword') keyword?: string,
  ) {
    const { tenantId } = await this.scopes.resolve(userId)
    if (page === undefined)
      return this.service.list(tenantId)
    return this.service.paginate(tenantId, Number(page), Number(pageSize) || 10, keyword)
  }

  @Get(':id')
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: 'MCP 服务详情' })
  async detail(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.detail(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Post()
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '登记 MCP 服务' })
  async create(@Body() dto: CreatePiMcpServerDto, @AuthUser('uid') userId: number) {
    return this.service.create(dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Post('probe')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '按草稿 config 探测工具列表（不落库）' })
  async probeDraft(@Body() body: { config: Record<string, unknown> }) {
    if (!body?.config || typeof body.config !== 'object')
      throw new BadRequestException('请求缺少连接配置 config')
    return this.service.probeDraft(body.config)
  }

  @Post(':id/probe')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '探测已保存服务的工具列表（不落库）' })
  async probe(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.probe(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Patch(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '更新 MCP 服务（带 configVersion 做并发校验）' })
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePiMcpServerDto, @AuthUser('uid') userId: number) {
    return this.service.update(id, dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Delete(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '删除 MCP 服务（被工作流引用时拒绝）' })
  async remove(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    await this.service.remove(id, (await this.scopes.resolve(userId)).tenantId)
  }
}

@ApiTags('PI 能力 - 外部系统')
@ApiSecurityAuth()
@Controller('pi-catalog/ext-systems')
export class PiExtSystemController {
  constructor(private readonly service: PiExtSystemService, private readonly scopes: PiScopeService) {}

  @Get()
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: '外部系统列表' })
  async list(
    @AuthUser('uid') userId: number,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('keyword') keyword?: string,
  ) {
    const { tenantId } = await this.scopes.resolve(userId)
    if (page === undefined)
      return this.service.list(tenantId)
    return this.service.paginate(tenantId, Number(page), Number(pageSize) || 10, keyword)
  }

  @Get(':id')
  @Perm(piCatalogPermissions.VIEW)
  @ApiOperation({ summary: '外部系统详情' })
  async detail(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.detail(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Post()
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '登记外部系统' })
  async create(@Body() dto: CreatePiExtSystemDto, @AuthUser('uid') userId: number) {
    return this.service.create(dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Post(':id/probe')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: 'mcp 模式下探测动作候选（不落库）' })
  async probe(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.probe(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Post(':id/test')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '连通性测试' })
  async test(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    return this.service.testConnection(id, (await this.scopes.resolve(userId)).tenantId)
  }

  @Patch(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '更新外部系统（带 configVersion 做并发校验）' })
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePiExtSystemDto, @AuthUser('uid') userId: number) {
    return this.service.update(id, dto, (await this.scopes.resolve(userId)).tenantId, userId)
  }

  @Delete(':id')
  @Perm(piCatalogPermissions.MANAGE)
  @ApiOperation({ summary: '删除外部系统（被工作流引用时拒绝）' })
  async remove(@Param('id', ParseIntPipe) id: number, @AuthUser('uid') userId: number) {
    await this.service.remove(id, (await this.scopes.resolve(userId)).tenantId)
  }
}

/**
 * 工作流编辑器用的聚合视图。
 * MCP 工具不入库，因此这里只列服务本身；具体工具由编辑器按需 probe。
 */
@ApiTags('PI 能力 - 目录')
@ApiSecurityAuth()
@Controller('pi-catalog')
export class PiCapabilityController {
  constructor(
    private readonly skills: PiSkillService,
    private readonly mcp: PiMcpService,
    private readonly systems: PiExtSystemService,
    private readonly scopes: PiScopeService,
  ) {}

  /**
   * 能力目录只返回名称与工具名，不含地址与凭据，因此登录即可读取：
   * 工作流编辑者未必拥有 pi-catalog 权限，但不给可选项就无法编排。
   * 真正的使用授权在发布校验与运行期判定。
   */
  @Get('capabilities')
  @AllowAnon()
  @ApiOperation({ summary: '可选能力目录（登录即可读取）' })
  async capabilities(@AuthUser('uid') userId: number) {
    const { tenantId } = await this.scopes.resolve(userId)
    const [skills, mcpServers, extSystems] = await Promise.all([
      this.skills.list(tenantId),
      this.mcp.list(tenantId),
      this.systems.list(tenantId),
    ])
    return {
      builtinTools: [
        { code: 'read', label: '读文件', risk: 'readonly' },
        { code: 'write', label: '写文件', risk: 'write' },
        { code: 'edit', label: '编辑文件', risk: 'write' },
        { code: 'bash', label: '执行命令', risk: 'exec' },
      ],
      skills: skills
        .filter(item => item.status === 'active')
        .map(item => ({ code: item.code, name: item.name, description: item.description, contentHash: item.contentHash })),
      mcpServers: mcpServers
        .filter(item => item.status === 'active')
        .map(item => ({
          code: item.code,
          name: item.name,
          type: item.type,
          allowedTools: item.allowedTools,
          toolCount: item.allowedTools.length,
        })),
      externalSystems: extSystems
        .filter(item => item.status === 'active')
        .map((item) => {
          const config = item.config ?? {}
          const actions = Array.isArray(config.actions) ? config.actions as Record<string, unknown>[] : []
          const allowedTools = Array.isArray(config.allowedTools)
            ? (config.allowedTools as unknown[]).filter((tool): tool is string => typeof tool === 'string')
            : []
          return {
            code: item.code,
            name: item.name,
            callMode: item.callMode,
            mcpTransport: config.mcpTransport === 'sse' ? 'sse' : 'http',
            allowedTools,
            dynamic: item.callMode === 'mcp',
            actions: actions
              .filter(action => action && action.enabled !== false && typeof action.code === 'string')
              .map(action => ({
                code: String(action.code),
                name: String(action.name ?? action.code),
                kind: action.kind === 'write' ? 'write' : 'read',
                description: typeof action.description === 'string' ? action.description : '',
              })),
          }
        }),
    }
  }
}
