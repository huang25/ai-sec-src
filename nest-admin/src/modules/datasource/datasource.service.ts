import type { DatasourceDto, DatasourceQueryDto, DatasourceUpdateDto } from './datasource.dto'
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'
import { instanceToPlain } from 'class-transformer'
import dm from 'dmdb'
import mysql from 'mysql2/promise'
import oracle from 'oracledb'
import pg from 'pg'

import { Repository } from 'typeorm'
import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'

import { DatasourceEntity } from './datasource.entity'

export interface DatasourceOverview {
  /** 数据源总数 */
  total: number
  /** 启用中数量 */
  enabled: number
  /** 可写数据源数量（read_write = readwrite） */
  writable: number
}

export interface TestConnectionResult {
  ok: boolean
  message: string
  testedAt: string
  elapsedMs: number
}

/** 解析 JDBC 地址得到的连接要素 */
interface JdbcParts {
  host: string | null
  port: number | null
  dbName: string | null
}

/**
 * 数据源管理。密码仅在内存中存在：
 * - 落库为 AES-256-GCM 密文（password_enc），密钥来自 env DATASOURCE_SECRET_KEY（与 pi-catalog PiSecretService 同一套方案）；
 * - 列表/详情永不返回密码，只返回密码指纹 password_fingerprint 供前端比对；
 * - 解密仅在连接测试时进行。
 */
@Injectable()
export class DatasourceService {
  constructor(
    @InjectRepository(DatasourceEntity)
    private readonly datasourceRepository: Repository<DatasourceEntity>,
    private readonly config: ConfigService,
  ) {}

  async list(query: DatasourceQueryDto): Promise<Pagination<DatasourceEntity>> {
    const { page, pageSize, keyword, code, name, type, readWrite, status } = query
    const qb = this.datasourceRepository.createQueryBuilder('ds')

    if (keyword) {
      qb.andWhere((sub) => {
        sub.where('ds.code ILIKE :kw', { kw: `%${keyword}%` })
          .orWhere('ds.name ILIKE :kw', { kw: `%${keyword}%` })
      })
    }
    if (code)
      qb.andWhere('ds.code ILIKE :code', { code: `%${code}%` })
    if (name)
      qb.andWhere('ds.name ILIKE :name', { name: `%${name}%` })
    if (type)
      qb.andWhere('ds.db_type = :dbType', { dbType: type.toLowerCase() })
    if (readWrite)
      qb.andWhere('ds.read_write = :readWrite', { readWrite })
    if (status)
      qb.andWhere('ds.status = :status', { status })

    qb.orderBy('ds.id', 'DESC')
    const result = await paginate(qb, { page, pageSize })
    // 总览数据（全量统计，与当前页无关）：总数 / 启用中 / 可写
    ;(result.meta as any).overview = await this.getOverview()
    return new Pagination(result.items.map(item => this.toVo(item)), result.meta)
  }

  /** 总览统计：数据源总数 / 启用中 / 可写数据源 */
  private async getOverview(): Promise<DatasourceOverview> {
    const [total, enabled, writable] = await Promise.all([
      this.datasourceRepository.count(),
      this.datasourceRepository.count({ where: { status: 'active' } }),
      this.datasourceRepository.count({ where: { readWrite: 'readwrite' } }),
    ])
    return { total, enabled, writable }
  }

  async detail(id: number): Promise<DatasourceEntity> {
    const item = await this.datasourceRepository.findOneBy({ id })
    if (!item)
      throw new NotFoundException('数据源不存在')

    return item
  }

  /** 详情（API 输出）：把计算字段物化为可序列化的自有属性 */
  async detailVo(id: number): Promise<DatasourceEntity> {
    return this.toVo(await this.detail(id))
  }

  /**
   * 全局 ClassSerializerInterceptor 走 class-transformer，原型上的 getter 不会被序列化。
   * 先 instanceToPlain（沿用实体上的 @Exclude / @Transform，剔除密码字段），再把计算字段
   * 作为自有属性补回，保证接口真正返回；返回类型仍按 DatasourceEntity 契约。
   */
  private toVo(entity: DatasourceEntity): DatasourceEntity {
    const plain = instanceToPlain(entity) as Record<string, unknown>
    return Object.assign(plain, {
      jdbcUrl: entity.jdbcUrl,
      accessMode: entity.accessMode,
      enabled: entity.enabled,
      lastTestOk: entity.lastTestOk,
    }) as unknown as DatasourceEntity
  }

  async create(dto: DatasourceDto): Promise<void> {
    await this.assertCodeAvailable(dto.code)
    const parts = this.parseJdbcUrl(dto.type, dto.jdbcUrl)
    await this.datasourceRepository.save(this.datasourceRepository.create({
      code: dto.code,
      name: dto.name,
      dbType: dto.type,
      host: parts.host,
      port: parts.port,
      dbName: parts.dbName,
      username: dto.username,
      readWrite: dto.accessMode ?? 'readonly',
      status: dto.enabled === false ? 'disabled' : 'active',
      poolMax: dto.poolMax ?? 5,
      remark: dto.remark,
      passwordEnc: dto.password ? this.encrypt(dto.password) : '',
      passwordFingerprint: dto.password ? this.fingerprint(dto.password) : '',
      createBy: dto.createBy,
      updateBy: dto.updateBy,
    }))
  }

  async update(id: number, dto: DatasourceUpdateDto): Promise<void> {
    const entity = await this.detail(id)
    if (dto.code && dto.code !== entity.code)
      await this.assertCodeAvailable(dto.code, id)

    const { password, jdbcUrl, type, accessMode, enabled, poolMax, remark, ...rest } = dto

    // 与新建（create）保持一致的「数据源类型 ↔ JDBC 地址」一致性校验。
    // 编辑时用户可能只改 type、原样提交旧地址（此时 jdbcUrl 等于按旧 dbType 拼装的 getter），
    // 若沿用原来「地址变化才解析」的守卫会跳过校验、直接改 dbType，导致类型与地址静默失配，
    // 且 jdbcUrl getter 随后按新类型重拼出另一套地址（表现为「JDBC 被自动改写」）。
    // 因此只要本次涉及 type / jdbcUrl，就用最终类型校验地址，复用 parseJdbcUrl 的错误提示，
    // 不匹配直接抛 BadRequestException，不写入任何变更。
    // 注意：entity.jdbcUrl 是按 dbType 计算的 getter，以下读取必须在 entity.dbType = type 之前。
    const finalType = type ?? entity.dbType
    if (type != null || jdbcUrl != null)
      this.parseJdbcUrl(finalType, jdbcUrl ?? entity.jdbcUrl)

    Object.assign(entity, rest)
    // 地址确实变更时才重新解析连接要素（用最终类型，已通过上面的校验）
    if (jdbcUrl && jdbcUrl !== entity.jdbcUrl)
      this.applyJdbcParts(entity, this.parseJdbcUrl(finalType, jdbcUrl))
    if (type)
      entity.dbType = type
    if (accessMode)
      entity.readWrite = accessMode
    if (typeof enabled === 'boolean')
      entity.status = enabled ? 'active' : 'disabled'
    if (poolMax != null)
      entity.poolMax = poolMax
    if (remark != null)
      entity.remark = remark
    if (password) {
      entity.passwordEnc = this.encrypt(password)
      entity.passwordFingerprint = this.fingerprint(password)
    }
    await this.datasourceRepository.save(entity)
  }

  async delete(id: number): Promise<void> {
    const entity = await this.detail(id)
    await this.datasourceRepository.remove(entity)
  }

  /** 连接测试：按当前配置建立临时连接执行 SELECT 1，并回写测试结果。停用的数据源不允许测试。 */
  async testConnection(id: number): Promise<TestConnectionResult> {
    const entity = await this.datasourceRepository.findOne({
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
    if (!entity)
      throw new NotFoundException('数据源不存在')
    if (entity.status !== 'active')
      throw new ServiceUnavailableException('数据源已停用，请先启用后再测试')

    const startAt = Date.now()
    let result: TestConnectionResult
    try {
      if (!entity.host || !entity.port)
        throw new Error('JDBC 地址缺失连接要素，请检查数据源配置')
      if (!entity.passwordEnc)
        throw new Error('未配置密码')
      const password = this.decrypt(entity.passwordEnc)
      const message = await this.probe(entity.dbType, entity, password)
      result = { ok: true, message: `连接成功：${message}`, testedAt: new Date().toISOString(), elapsedMs: Date.now() - startAt }
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      result = { ok: false, message: `连接失败：${message}`.slice(0, 255), testedAt: new Date().toISOString(), elapsedMs: Date.now() - startAt }
    }

    await this.datasourceRepository.update(id, {
      lastTestAt: new Date(),
      lastTestStatus: result.ok ? 'success' : 'failed',
      lastTestMessage: result.message,
    })
    return result
  }

  private async probe(dbType: string, entity: DatasourceEntity, password: string): Promise<string> {
    if (dbType === 'mysql') {
      const conn = await mysql.createConnection({
        host: entity.host,
        port: entity.port,
        user: entity.username,
        password,
        database: entity.dbName,
        connectTimeout: 5000,
        multipleStatements: false,
      })
      try {
        const [rows] = await conn.query('SELECT VERSION() AS v')
        const version = (rows as Array<{ v: string }>)[0]?.v ?? ''
        return `MySQL ${version}, 查询正常`
      }
      finally {
        await conn.end()
      }
    }
    if (dbType === 'postgres') {
      const client = new pg.Client({
        host: entity.host,
        port: entity.port,
        user: entity.username,
        password,
        database: entity.dbName,
        connectionTimeoutMillis: 5000,
        statement_timeout: 5000,
      })
      await client.connect()
      try {
        const res = await client.query('SELECT version() AS v')
        return String(res.rows[0]?.v ?? 'PostgreSQL OK').slice(0, 120)
      }
      finally {
        await client.end()
      }
    }
    if (dbType === 'oracle') {
      const connection = await oracle.getConnection({
        user: entity.username,
        password,
        connectString: `${entity.host}:${entity.port}/${entity.dbName}`,
      })
      try {
        await connection.execute('SELECT 1 FROM DUAL')
        return 'Oracle 连接正常，查询正常'
      }
      finally {
        await connection.close()
      }
    }
    if (dbType === 'dm') {
      // 与能力执行器一致：dmdb 命名驱动，connectString 为 host:port（达梦实例由端口定位）
      const connection = await dm.getConnection({
        user: entity.username,
        password,
        connectString: `${entity.host}:${entity.port}`,
        socketTimeout: 5000,
      })
      try {
        await connection.execute('SELECT 1 FROM DUAL')
        return '达梦连接正常，查询正常'
      }
      finally {
        await connection.close()
      }
    }
    throw new ServiceUnavailableException(`暂不支持 ${dbType} 类型的连接测试`)
  }

  /**
   * 解析 JDBC 地址为连接要素（host / port / dbName）。
   * 支持：
   *   jdbc:mysql://host:port/db、jdbc:postgresql://host:port/db、
   *   jdbc:oracle:thin:@//host:port/service、jdbc:dm://host:port[/db]
   */
  private parseJdbcUrl(type: string | undefined, jdbcUrl: string): JdbcParts {
    const t = (type ?? '').toLowerCase()
    const raw = jdbcUrl.trim()

    if (t === 'oracle') {
      const m = /^jdbc:oracle:thin:@\/\/([^/:?#]+):(\d+)\/([^?]+)$/i.exec(raw)
      if (!m)
        throw new BadRequestException(`无法解析 Oracle JDBC 地址：${jdbcUrl}，期望格式 jdbc:oracle:thin:@//host:1521/service`)
      return { host: m[1], port: Number(m[2]), dbName: m[3] }
    }

    // DM(达梦)：jdbc:dm://host:port[/dbname]（dbname 可选；与执行链路一致，连接用 host:port）
    if (t === 'dm') {
      const m = /^jdbc:dm:\/\/([^/:?#]+)(?::(\d+))?(?:\/([^?]+))?/i.exec(raw)
      if (!m)
        throw new BadRequestException(`无法解析 DM(达梦) JDBC 地址：${jdbcUrl}，期望格式 jdbc:dm://host:5236/dbname`)
      return { host: m[1], port: m[2] ? Number(m[2]) : 5236, dbName: m[3] ? decodeURIComponent(m[3]) : null }
    }

    const m = /^jdbc:(mysql|postgresql|postgres):\/\/([^/:?#]+)(?::(\d+))?(?:\/([^?]+))?/i.exec(raw)
    if (!m) {
      if (t === 'mysql' || t === 'postgres')
        throw new BadRequestException(`无法解析 JDBC 地址：${jdbcUrl}，期望格式 jdbc:mysql://host:3306/dbname 或 jdbc:postgresql://host:5432/dbname`)
      return { host: null, port: null, dbName: null }
    }
    const defaultPort = m[1].toLowerCase() === 'mysql' ? 3306 : 5432
    return {
      host: m[2],
      port: m[3] ? Number(m[3]) : defaultPort,
      dbName: m[4] ? decodeURIComponent(m[4]) : null,
    }
  }

  private applyJdbcParts(entity: DatasourceEntity, parts: JdbcParts): void {
    entity.host = parts.host
    entity.port = parts.port
    entity.dbName = parts.dbName
  }

  private async assertCodeAvailable(code: string, selfId?: number): Promise<void> {
    const exists = await this.datasourceRepository.findOneBy({ code })
    if (exists && exists.id !== selfId)
      throw new ConflictException('数据源编码已存在')
  }

  private material(): Buffer {
    const raw = this.config.get<string>('DATASOURCE_SECRET_KEY') ?? process.env.DATASOURCE_SECRET_KEY ?? ''
    if (raw.length < 16)
      throw new ServiceUnavailableException('DATASOURCE_SECRET_KEY 未配置，或长度少于 16 个字符')
    return scryptSync(raw, 'datasource-secret-v1', 32)
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.material(), iv)
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  }

  private decrypt(cipherText: string): string {
    const buffer = Buffer.from(cipherText, 'base64')
    if (buffer.length < 29)
      throw new ServiceUnavailableException('密码密文已损坏')
    const decipher = createDecipheriv('aes-256-gcm', this.material(), buffer.subarray(0, 12))
    decipher.setAuthTag(buffer.subarray(12, 28))
    return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8')
  }

  private fingerprint(plain: string): string {
    return createHash('sha256').update(plain).digest('hex').slice(0, 32)
  }
}
