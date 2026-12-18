import type { DsParamSpec, DsPreparedQuery } from './ds-sql-rewrite'
import { createDecipheriv, scryptSync } from 'node:crypto'
import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'
import dm from 'dmdb'
import mysql from 'mysql2/promise'
import oracle from 'oracledb'
import pg from 'pg'

import { Repository } from 'typeorm'

import { DatasourceEntity } from '../datasource.entity'
import { DsCapabilityConfigEntity } from './ds-capability-config.entity'
import { lintSql } from './ds-sql-lint'
import { extractSqlParams, parseParamSchema, prepareSql, STATEMENT_TIMEOUT_MS } from './ds-sql-rewrite'

/**
 * 统一执行器返回的统一信封（原样放入 tools/call 的 structuredContent）。
 * v13：写语句（INSERT/UPDATE，readwrite 数据源）返回 rows_affected（受影响行数，决策 #5：
 * 不支持 RETURNING 回行；rows 恒为空数组，投影/脱敏/限行对写语句跳过）。
 */
export interface DsExecutorResult {
  /** 写语句受影响行数（mysql affectedRows / pg rowCount / oracle·dm rowsAffected）；查询语句无此字段 */
  rows_affected?: number
  rows: Array<Record<string, unknown>>
  total: number
  /** 是否因超过结果集上限被截断（写语句恒 false） */
  truncated: boolean
  page: number
  page_size: number
  elapsed_ms: number
}

/** 单次执行的结果集上限（防止打爆内存/模型上下文） */
const MAX_RESULT_ROWS = 500

/**
 * 脱敏（决策 v10）：命中 mask_columns 列的值按判定链打码——
 *   ① 身份证（15/18 位）→ 保前 4 后 4
 *   ② 手机号（1[3-9] 开头 11 位）→ 保前 3 后 4
 *   ③ 邮箱（x@y 格式）→ 本地部分保首字符 + @ + 域名原样
 *   ④ 长度兜底（与 ①② 未命中的任意字符串/数字/Date 等所有类型）→
 *      ≤4 全打码；5–8 保前 2 后 2；9–18 保前 3 后 3；>18 保前 4 后 4
 * 触发范围仅为作者勾选的 mask_columns，不做列名关键词自动识别（避免误伤业务列）。
 */
function maskValue(value: unknown): unknown {
  if (value === null || value === undefined)
    return value
  let text: string
  if (typeof value === 'string') {
    text = value
  }
  else if (value instanceof Date) {
    // 决策：Date 同样打码（作者勾了日期列即要求其不可见），转 ISO 字符串走长度兜底
    text = value.toISOString()
  }
  else if (typeof value === 'number' || typeof value === 'boolean') {
    text = String(value)
  }
  else if (typeof value === 'bigint') {
    text = value.toString()
  }
  else if (typeof (value as { toString?: unknown }).toString === 'function') {
    text = String(value)
  }
  else {
    return value
  }
  if (text === '')
    return text

  // ① 身份证：保留前 4 后 4（15 位为 GB11643-1989 旧标准纯数字；18 位末位可为 X）
  if (/^\d{15}$/.test(text) || /^\d{17}[\dX]$/i.test(text))
    return `${text.slice(0, 4)}**********${text.slice(-4)}`
  // ② 手机号：保留前 3 后 4
  if (/^1[3-9]\d{9}$/.test(text))
    return `${text.slice(0, 3)}****${text.slice(-4)}`
  // ③ 邮箱：本地部分保首字符，@ 与域名原样保留
  const at = text.indexOf('@')
  if (at > 0 && at < text.length - 1 && /^[^@\s]+@[^@\s]+$/.test(text)) {
    const [, domain] = text.split('@')
    return `${text[0]}***@${domain}`
  }
  // ④ 长度兜底：四段式（≤4 全打码 / 5–8 保 2+2 / 9–18 保 3+3 / >18 保 4+4）
  return maskByLength(text)
}

/** 长度四段式兜底打码 */
function maskByLength(text: string): string {
  const len = text.length
  if (len <= 4)
    return '*'.repeat(len)
  const keepStart = len <= 8 ? 2 : len <= 18 ? 3 : 4
  const keepEnd = keepStart
  return `${text.slice(0, keepStart)}${'*'.repeat(Math.max(len - keepStart - keepEnd, 3))}${text.slice(-keepEnd)}`
}

/**
 * 全平台单一统一执行器（配置驱动）。
 *
 * 入参 capability_code + arguments
 *   → 查 sys_ds_capability_config 拿到 sql_text / input_schema / datasource_id / output_columns / mask_columns
 *   → 查 sys_datasource 拿到连接信息（password_enc 解密）
 *   → prepareSql（v13 双态）：读链路现状不变；readwrite 数据源下首关键字
 *     INSERT/UPDATE 走写链路（白名单 → UPDATE WHERE 强制 → 校验填充禁剪枝 → 方言改写）
 *   → 临时连接绑定位置参数执行（四库统一 10s 语句超时）
 *   → 读：投影/脱敏/限行；写：仅受影响行数（决策 #5）
 *   → 返回统一信封
 *
 * 不为每个能力写执行器类；新增能力只需插一条配置（编码 + SQL + 数据源），零代码改动、零发版。
 */
@Injectable()
export class DsCapabilityExecutor {
  private readonly logger = new Logger(DsCapabilityExecutor.name)

  constructor(
    @InjectRepository(DsCapabilityConfigEntity)
    private readonly configRepo: Repository<DsCapabilityConfigEntity>,
    @InjectRepository(DatasourceEntity)
    private readonly datasourceRepo: Repository<DatasourceEntity>,
    private readonly config: ConfigService,
  ) {}

  async execute(capabilityCode: string, args: Record<string, unknown>): Promise<DsExecutorResult> {
    // 1. 查能力定义（只认 active；含执行所需列，sqlText 不对外）
    const config = await this.configRepo.findOne({
      where: { capabilityCode, status: 'active' },
      select: {
        id: true,
        capabilityCode: true,
        name: true,
        inputSchema: true,
        datasourceId: true,
        sqlText: true,
        outputColumns: true,
        maskColumns: true,
      },
    })
    if (!config)
      throw new BadRequestException(`能力不存在或已停用：${capabilityCode}`)
    if (!config.sqlText)
      throw new BadRequestException(`能力 ${capabilityCode} 未配置查询语句`)

    // 2. 查数据源连接（数据源也必须 active）
    const ds = await this.datasourceRepo.findOne({
      where: { id: config.datasourceId, status: 'active' },
      select: {
        id: true,
        dbType: true,
        host: true,
        port: true,
        dbName: true,
        username: true,
        passwordEnc: true,
        readWrite: true,
      },
    })
    if (!ds)
      throw new ServiceUnavailableException(`数据源不可用：${capabilityCode}`)
    if (!ds.host || !ds.port || !ds.username)
      throw new ServiceUnavailableException(`数据源连接要素不完整：${capabilityCode}`)
    if (!ds.passwordEnc)
      throw new ServiceUnavailableException(`数据源未配置密码：${capabilityCode}`)

    // 3. SQL 预处理；读写模式来自数据源（v13 决策 #1：父控子，readonly 数据源下写语句被拒）
    const mode = ds.readWrite === 'readwrite' ? 'readwrite' as const : 'readonly' as const
    const prepared = prepareSql(config.sqlText, config.inputSchema, ds.dbType, args, mode)

    const password = this.decrypt(ds.passwordEnc)
    const startedAt = Date.now()

    // 4. 执行（临时连接，用完即放；语句超时各库统一 10s）；写语句走写分支仅返受影响行数
    if (prepared.kind === 'write') {
      const rowsAffected = await this.write(ds, password, prepared)
      if (prepared.dropped.length > 0)
        this.logger.warn(`能力 ${capabilityCode} 忽略未声明参数：${prepared.dropped.join(', ')}`)
      const result: DsExecutorResult = {
        rows_affected: rowsAffected,
        rows: [],
        total: 0,
        truncated: false,
        page: 1,
        page_size: 0,
        elapsed_ms: Date.now() - startedAt,
      }
      return result
    }

    const rows = await this.query(ds, password, prepared)
    if (prepared.dropped.length > 0)
      this.logger.warn(`能力 ${capabilityCode} 忽略未声明参数：${prepared.dropped.join(', ')}`)
    if (prepared.pruned.length > 0)
      this.logger.log(`能力 ${capabilityCode} 剪除未传可选条件：${prepared.pruned.join(', ')}`)

    // 5. 投影 + 脱敏 + 限规模
    const outputColumns = Array.isArray(config.outputColumns) ? config.outputColumns : undefined
    const maskColumns = new Set(Array.isArray(config.maskColumns) ? config.maskColumns : [])
    let projected = rows
    if (outputColumns && outputColumns.length > 0)
      projected = rows.map(r => this.pick(r, outputColumns))

    const truncated = projected.length > MAX_RESULT_ROWS
    projected = truncated ? projected.slice(0, MAX_RESULT_ROWS) : projected

    // 统一信封
    const result: DsExecutorResult = {
      rows: projected.map(r => this.applyMask(r, maskColumns)),
      total: rows.length,
      truncated,
      page: 1,
      page_size: projected.length,
      elapsed_ms: Date.now() - startedAt,
    }
    return result
  }

  /**
   * 保存能力前的 SQL 可执行性预检：静态改写 + 真实连库执行一次，确认表/列/语法/权限均正常。
   *
   * 通过子查询包一层 `WHERE 1 = 0` 保证不返回真实业务数据（只读 SELECT 无副作用），
   * 由数据库完成语法解析与对象校验；占位参数取 input_schema.default，缺失时按 type 造安全值。
   * 任何失败都抛 BadRequestException 阻止保存，错误信息截取防过长。
   */
  async validateSql(ds: DatasourceEntity, sqlText: string, inputSchema: unknown): Promise<void> {
    // 前置校验：连接要素缺失时给出可读提示，避免 decrypt(undefined) 抛 Buffer 底层错误
    if (!ds.host || !ds.port || !ds.username)
      throw new BadRequestException('数据源连接要素不完整（地址/端口/账号），无法校验 SQL')
    if (!ds.passwordEnc)
      throw new BadRequestException('数据源未配置密码，无法校验 SQL，请先在数据源中录入口令')
    try {
      // 第一层：轻量正则预检，先筛掉明显的低级错误（按库适配），不连库
      lintSql(sqlText, ds.dbType ?? '')
      // 第二层：静态改写 + 参数填充，生成方言占位 SQL
      const args = this.buildProbeArgs(sqlText, inputSchema, ds.dbType ?? '')
      const prepared = prepareSql(sqlText, inputSchema, ds.dbType ?? '', args)
      // 无 AS 的子查询别名 mysql / pg / oracle / dm 均兼容；WHERE 1 = 0 让库完成解析但不返回数据。
      // 沿用同事 v12 的 DsPreparedQuery 结构：dm 走 namedParams 命名绑定，其余库走 params 位置绑定。
      const probe: DsPreparedQuery = {
        ...prepared,
        sql: `SELECT * FROM (${prepared.sql}) __ds_probe WHERE 1 = 0`,
      }
      const password = this.decrypt(ds.passwordEnc)
      await this.query(ds, password, probe)
    }
    catch (error) {
      if (error instanceof BadRequestException)
        throw error
      const message = error instanceof Error ? error.message : String(error)
      throw new BadRequestException(`SQL 校验失败：${message.slice(0, 300)}`)
    }
  }

  /** 为预检构造占位参数：优先 schema.default，缺失时按声明类型给安全值，避免剪枝/必填报错 */
  private buildProbeArgs(sqlText: string, inputSchema: unknown, dbType: string): Record<string, unknown> {
    const names = extractSqlParams(sqlText, dbType)
    const specs = parseParamSchema(inputSchema)
    const args: Record<string, unknown> = {}
    for (const name of names) {
      const spec: DsParamSpec | undefined = specs.get(name)
      args[name] = spec?.default !== undefined
        ? spec.default
        : this.probeValueByType(spec?.type)
    }
    return args
  }

  private probeValueByType(type?: DsParamSpec['type']): unknown {
    switch (type) {
      case 'integer':
      case 'number': return 0
      case 'boolean': return false
      case 'array': return []
      default: return ''
    }
  }

  /**
   * 执行写语句（v13，仅 readwrite 数据源；INSERT/UPDATE）：按库分派取受影响行数（决策 #5）。
   *   mysql affectedRows / pg rowCount / oracle rowsAffected / dm rowsAffected；
   *   语句超时与读链路同口径（决策 v11/v12；dm socketTimeout 为连接属性下发）。
   *   pg 的 rowCount 在 INSERT/UPDATE 均为受影响行数（RETURNING 不启用，rows 弃）。
   */
  private async write(ds: DatasourceEntity, password: string, prepared: DsPreparedQuery): Promise<number> {
    if (ds.dbType === 'mysql') {
      const conn = await mysql.createConnection({
        host: ds.host,
        port: ds.port,
        user: ds.username,
        password,
        database: ds.dbName,
        connectTimeout: 5000,
        multipleStatements: false,
        rowsAsArray: false,
      })
      try {
        const [result] = await conn.query(prepared.sql, prepared.params)
        const header = result as { affectedRows?: number }
        return header.affectedRows ?? 0
      }
      finally {
        await conn.end()
      }
    }
    if (ds.dbType === 'postgres') {
      const client = new pg.Client({
        host: ds.host,
        port: ds.port,
        user: ds.username,
        password,
        database: ds.dbName,
        connectionTimeoutMillis: 5000,
        statement_timeout: STATEMENT_TIMEOUT_MS,
      })
      await client.connect()
      try {
        const res = await client.query(prepared.sql, prepared.params)
        return res.rowCount ?? 0
      }
      finally {
        await client.end()
      }
    }
    if (ds.dbType === 'oracle') {
      const connection = await oracle.getConnection({
        user: ds.username,
        password,
        connectString: `${ds.host}:${ds.port}/${ds.dbName}`,
      })
      try {
        connection.callTimeout = STATEMENT_TIMEOUT_MS
        const res = await connection.execute(prepared.sql, prepared.params, {})
        return res.rowsAffected ?? 0
      }
      finally {
        await connection.close()
      }
    }
    if (ds.dbType === 'dm') {
      // dmdb 与 oracledb 同构（连接测试、执行面已验证；rowsAffected 占位符形态待 DM 实库补验）
      const connection = await dm.getConnection({
        user: ds.username,
        password,
        connectString: `${ds.host}:${ds.port}`,
        socketTimeout: STATEMENT_TIMEOUT_MS,
      })
      try {
        const res = await connection.execute(prepared.sql, prepared.namedParams ?? {}, {})
        return res.rowsAffected ?? 0
      }
      finally {
        await connection.close()
      }
    }
    throw new ServiceUnavailableException(`暂不支持 ${ds.dbType} 类型的数据源执行`)
  }

  /**
   * 执行查询（按库分派，参数已在改写层处理）：
   *   mysql `?` / pg `$N` / oracle `:N` 位置绑定；
   *   dm `:name` 原生命名绑定（namedParams 对象，数组参数已展开为多键）；
   *   四库统一 10s 语句超时（决策 v11/v12；dm socketTimeout 为连接属性下发）。
   */
  private async query(ds: DatasourceEntity, password: string, prepared: DsPreparedQuery): Promise<Array<Record<string, unknown>>> {
    if (ds.dbType === 'mysql') {
      const conn = await mysql.createConnection({
        host: ds.host,
        port: ds.port,
        user: ds.username,
        password,
        database: ds.dbName,
        connectTimeout: 5000,
        multipleStatements: false,
        rowsAsArray: false,
      })
      try {
        // 仅对 SELECT 生效，与只读白名单天然契合；语句级超时兜底慢查询拖死连接
        await conn.query(`SET SESSION max_execution_time = ${STATEMENT_TIMEOUT_MS}`)
        const [rows] = await conn.query(prepared.sql, prepared.params)
        return rows as Array<Record<string, unknown>>
      }
      finally {
        await conn.end()
      }
    }
    if (ds.dbType === 'postgres') {
      const client = new pg.Client({
        host: ds.host,
        port: ds.port,
        user: ds.username,
        password,
        database: ds.dbName,
        connectionTimeoutMillis: 5000,
        statement_timeout: STATEMENT_TIMEOUT_MS,
      })
      await client.connect()
      try {
        const res = await client.query(prepared.sql, prepared.params)
        return res.rows
      }
      finally {
        await client.end()
      }
    }
    if (ds.dbType === 'oracle') {
      const connection = await oracle.getConnection({
        user: ds.username,
        password,
        connectString: `${ds.host}:${ds.port}/${ds.dbName}`,
      })
      try {
        // Thin 模式无需 Oracle Instant Client；OUT_FORMAT_OBJECT 统一返回对象行；
        // 改写层产 ：N 位置占位符（决策 v12 修复 ：v11 遗留 $N 形态缺陷）
        connection.callTimeout = STATEMENT_TIMEOUT_MS
        const res = await connection.execute(prepared.sql, prepared.params, { outFormat: oracle.OUT_FORMAT_OBJECT })
        return (res.rows ?? []) as Array<Record<string, unknown>>
      }
      finally {
        await connection.close()
      }
    }
    if (ds.dbType === 'dm') {
      // dmdb 命名绑定（决策 v12；已入仓 runtime 依赖（v12 后续：原「暂不入仓」决策改为转正），待 DM 实库补验 socketTimeout 行为与 :name 占位符形态）
      const connection = await dm.getConnection({
        user: ds.username,
        password,
        connectString: `${ds.host}:${ds.port}`,
        socketTimeout: STATEMENT_TIMEOUT_MS,
      })
      try {
        const res = await connection.execute(prepared.sql, prepared.namedParams ?? {}, { outFormat: dm.OUT_FORMAT_OBJECT })
        return (res.rows ?? []) as Array<Record<string, unknown>>
      }
      finally {
        await connection.close()
      }
    }
    throw new ServiceUnavailableException(`暂不支持 ${ds.dbType} 类型的数据源执行`)
  }

  /**
   * 按白名单投影列（大小写不敏感，决策 v11：Oracle 未加引号标识符返回大写行键）。
   * 保留行内原始键名，仅匹配时小写比对；未命中的白名单列忽略。
   */
  private pick(row: Record<string, unknown>, columns: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (columns.some(col => col.toLowerCase() === key.toLowerCase()))
        out[key] = value
    }
    return out
  }

  /** 对命中敏感列的字段脱敏（大小写不敏感匹配，与 pick 同口径） */
  private applyMask(row: Record<string, unknown>, maskColumns: Set<string>): Record<string, unknown> {
    if (maskColumns.size === 0)
      return row
    const lowered = new Set([...maskColumns].map(c => c.toLowerCase()))
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      out[k] = lowered.has(k.toLowerCase()) ? maskValue(v) : v
    }
    return out
  }

  // ---- 口令解密（与 DatasourceService 同一套 AES-256-GCM 方案） ----
  private material(): Buffer {
    const raw = this.config.get<string>('DATASOURCE_SECRET_KEY') ?? process.env.DATASOURCE_SECRET_KEY ?? ''
    if (raw.length < 16)
      throw new ServiceUnavailableException('DATASOURCE_SECRET_KEY 未配置，或长度少于 16 个字符')
    return scryptSync(raw, 'datasource-secret-v1', 32)
  }

  private decrypt(cipherText: string): string {
    const buffer = Buffer.from(cipherText, 'base64')
    if (buffer.length < 29)
      throw new ServiceUnavailableException('密码密文已损坏')
    const decipher = createDecipheriv('aes-256-gcm', this.material(), buffer.subarray(0, 12))
    decipher.setAuthTag(buffer.subarray(12, 28))
    return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8')
  }
}
