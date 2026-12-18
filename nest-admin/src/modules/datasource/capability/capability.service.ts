import type { CapabilityCreateDto, CapabilityQueryDto, CapabilityUpdateDto, SetCapabilityRolesDto } from './capability.dto'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { InjectEntityManager, InjectRepository } from '@nestjs/typeorm'

import { EntityManager, In, Repository } from 'typeorm'

import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'
import { RoleEntity } from '~/modules/system/role/role.entity'

import { DatasourceEntity } from '../datasource.entity'
import { DsCapabilityConfigEntity } from './ds-capability-config.entity'
import { DsCapabilityExecutor } from './ds-capability-executor.service'
import { DsRoleCapabilityEntity } from './ds-role-capability.entity'
import { extractSqlParams, parseParamSchema } from './ds-sql-rewrite'

@Injectable()
export class CapabilityService {
  constructor(
    @InjectRepository(DsCapabilityConfigEntity)
    private readonly capabilityRepository: Repository<DsCapabilityConfigEntity>,
    @InjectRepository(DatasourceEntity)
    private readonly datasourceRepository: Repository<DatasourceEntity>,
    @InjectRepository(DsRoleCapabilityEntity)
    private readonly roleCapabilityRepository: Repository<DsRoleCapabilityEntity>,
    @InjectRepository(RoleEntity)
    private readonly roleRepository: Repository<RoleEntity>,
    @InjectEntityManager() private readonly entityManager: EntityManager,
    private readonly executor: DsCapabilityExecutor,
  ) {}

  /** 能力列表（分页，按数据源过滤） */
  async list(datasourceId: number, query: CapabilityQueryDto): Promise<Pagination<DsCapabilityConfigEntity>> {
    const { page, pageSize, keyword, status } = query
    const qb = this.capabilityRepository.createQueryBuilder('cap')
      .where('cap.datasource_id = :datasourceId', { datasourceId })

    if (keyword) {
      qb.andWhere((sub) => {
        sub.where('cap.capability_code ILIKE :kw', { kw: `%${keyword}%` })
          .orWhere('cap.name ILIKE :kw', { kw: `%${keyword}%` })
      })
    }
    if (status)
      qb.andWhere('cap.status = :status', { status })

    qb.orderBy('cap.id', 'DESC')
    return paginate(qb, { page, pageSize })
  }

  /**
   * 按 ID 取数据源，并显式带出 passwordEnc。
   * password_enc 在实体上标记了 select: false，findOneBy 默认不查询该列，
   * 会导致 validateSql → decrypt(undefined) 抛出 Buffer.from(undefined) 的晦涩报错，
   * 故此处统一用 select 显式声明所需列。
   */
  private findDatasourceWithPassword(id: number): Promise<DatasourceEntity | null> {
    return this.datasourceRepository.findOne({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        dbType: true,
        host: true,
        port: true,
        dbName: true,
        username: true,
        passwordEnc: true,
        status: true,
        readWrite: true,
      },
    })
  }

  async detail(id: number): Promise<DsCapabilityConfigEntity> {
    const item = await this.capabilityRepository.findOneBy({ id })
    if (!item)
      throw new NotFoundException('能力不存在')
    return item
  }

  async create(datasourceId: number, dto: CapabilityCreateDto): Promise<void> {
    const datasource = await this.findDatasourceWithPassword(datasourceId)
    if (!datasource)
      throw new NotFoundException('数据源不存在')
    this.assertTextChainAllParamsRequired(datasource.dbType, dto.sqlText, dto.inputSchema)
    await this.assertCodeAvailable(dto.code)
    await this.executor.validateSql(datasource, dto.sqlText, dto.inputSchema)

    await this.capabilityRepository.insert({
      datasourceId,
      capabilityCode: dto.code,
      name: dto.name,
      description: dto.description,
      inputSchema: this.normalizeInputSchema(dto.inputSchema),
      outputColumns: dto.outputColumns ?? null,
      maskColumns: dto.maskColumns ?? null,
      sqlText: dto.sqlText,
      remark: dto.remark,
      status: 'active',
      createBy: dto.createBy,
      updateBy: dto.updateBy,
    })
  }

  async update(id: number, dto: CapabilityUpdateDto): Promise<void> {
    const entity = await this.detail(id)
    const oldCode = entity.capabilityCode
    const codeChanged = !!dto.code && dto.code !== oldCode
    if (codeChanged)
      await this.assertCodeAvailable(dto.code!, id)

    const { code, ...rest } = dto
    const sqlChanged = dto.sqlText !== undefined || dto.inputSchema !== undefined
    Object.assign(entity, { ...rest, ...(code && { capabilityCode: code }) })
    if (entity.inputSchema)
      entity.inputSchema = this.normalizeInputSchema(entity.inputSchema)

    // 仅 SQL / 入参变更时校验参数并连库预检；启停等只传 status 的操作不触发。
    if (sqlChanged) {
      const datasource = await this.findDatasourceWithPassword(entity.datasourceId)
      this.assertTextChainAllParamsRequired(datasource?.dbType, entity.sqlText, entity.inputSchema)
      if (!datasource)
        throw new NotFoundException('数据源不存在，无法校验 SQL')
      await this.executor.validateSql(datasource, entity.sqlText, entity.inputSchema)
    }
    await this.entityManager.transaction(async (manager) => {
      await manager.save(entity)
      // 授权表以 capability_code 关联，能力改编码时须同步，否则旧授权变成孤儿、鉴权失效
      if (codeChanged) {
        await manager.update(DsRoleCapabilityEntity, { capabilityCode: oldCode }, { capabilityCode: code! })
      }
    })
  }

  async delete(id: number): Promise<void> {
    const entity = await this.detail(id)
    await this.entityManager.transaction(async (manager) => {
      await manager.delete(DsRoleCapabilityEntity, { capabilityCode: entity.capabilityCode })
      await manager.delete(DsCapabilityConfigEntity, { id })
    })
  }

  /**
   * 授权弹窗的角色候选列表：只暴露 id/name/value/status，仅启用角色、最多 100 个。
   * 供 capability grant 接口使用，避免复用需要 system:role:list 的管理端角色列表接口。
   */
  async listGrantableRoles(): Promise<Array<{ id: number, name: string, value: string, status: number }>> {
    const rows = await this.roleRepository.find({
      where: { status: 1 },
      select: { id: true, name: true, value: true, status: true },
      order: { id: 'ASC' },
      take: 100,
    })
    return rows.map(r => ({ id: r.id, name: r.name, value: r.value, status: r.status }))
  }

  /** 查询能力已授权的角色 ID 列表（回填勾选状态用） */
  async listGrantedRoleIds(capabilityId: number): Promise<number[]> {
    const capability = await this.detail(capabilityId)
    const rows = await this.roleCapabilityRepository.find({
      where: { capabilityCode: capability.capabilityCode },
      select: { roleId: true },
      order: { roleId: 'ASC' },
    })
    return rows.map(r => r.roleId)
  }

  /**
   * 全量设置能力的授权角色：roleIds 即最终集合。
   * 采用差量增删（保留未变动记录及其 created_at），并在单事务内完成，避免中间态。
   */
  async setGrantedRoles(capabilityId: number, dto: SetCapabilityRolesDto): Promise<void> {
    const capability = await this.detail(capabilityId)
    const targetIds = [...new Set(dto.roleIds)]

    // 授权表无外键，应用层校验角色合法性，避免写入不存在的角色 ID
    if (targetIds.length > 0) {
      const found = await this.roleRepository.countBy({ id: In(targetIds) })
      if (found !== targetIds.length)
        throw new BadRequestException('存在无效的角色 ID')
    }

    await this.entityManager.transaction(async (manager) => {
      const repo = manager.getRepository(DsRoleCapabilityEntity)
      const rows = await repo.find({
        where: { capabilityCode: capability.capabilityCode },
        select: { roleId: true },
      })
      const currentIds = new Set(rows.map(r => r.roleId))
      const targetSet = new Set(targetIds)

      const toAdd = targetIds.filter(id => !currentIds.has(id))
      const toRemove = [...currentIds].filter(id => !targetSet.has(id))

      if (toAdd.length) {
        await repo.insert(toAdd.map(roleId => ({
          roleId,
          capabilityCode: capability.capabilityCode,
        })))
      }
      if (toRemove.length) {
        await repo.delete({
          capabilityCode: capability.capabilityCode,
          roleId: In(toRemove),
        })
      }
    })
  }

  /** 保存时补齐 MCP 标准入参结构：type 固定 object、默认禁止额外字段；description/enum/min/max 交由前端按 MCP 语义填写 */
  private normalizeInputSchema(
    schema: Record<string, unknown> | undefined,
  ): Record<string, unknown> | undefined {
    if (!schema)
      return schema
    return { ...schema, type: 'object', additionalProperties: false }
  }

  /**
   * Oracle / DM 驱动不支持 mysql/pg 那种「未传可选参数 → AST 剪掉 WHERE 条件」的动态调整，
   * 因此 SQL 中出现的每个 :name 都必须在 input_schema.properties 声明且列入 required。
   */
  private assertTextChainAllParamsRequired(dbType: string | undefined, sqlText: string, inputSchema: unknown): void {
    const t = (dbType ?? '').toLowerCase()
    if (t !== 'oracle' && t !== 'dm')
      return
    const specs = parseParamSchema(inputSchema)
    for (const spec of specs.values()) {
      if (!spec.required)
        throw new BadRequestException(`${t === 'dm' ? '达梦' : 'Oracle'}数据源要求所有动态参数必填，请将 ${spec.name} 加入 inputSchema.required`)
    }
    for (const name of extractSqlParams(sqlText, t)) {
      if (!specs.has(name))
        throw new BadRequestException(`${t === 'dm' ? '达梦' : 'Oracle'}数据源要求在 inputSchema.properties 中声明所有 SQL 参数，缺少：${name}`)
    }
  }

  private async assertCodeAvailable(code: string, selfId?: number): Promise<void> {
    const exists = await this.capabilityRepository.findOneBy({ capabilityCode: code })
    if (exists && exists.id !== selfId)
      throw new ConflictException('能力编码已存在')
  }
}
