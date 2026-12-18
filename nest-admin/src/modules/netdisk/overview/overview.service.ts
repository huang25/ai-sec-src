import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import dayjs from 'dayjs'
import { Repository } from 'typeorm'

import { NETDISK_ROOT } from '~/constants/oss.constant'
import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'
import { NetdiskFileEntity } from '~/modules/netdisk/meta/netdisk-file.entity'
import { OperationLogEntity } from '~/modules/system/log/entities/operation-log.entity'

import { MinioService } from '../storage/minio.service'

import {
  CountInfo,
  FileRankingItem,
  FlowInfo,
  HitInfo,
  MemberStatItem,
  MemberStatResult,
  OverviewOperationItem,
  SpaceInfo,
  StatQueryDto,
  TypeStatItem,
  TypeStatResult,
  ViewBehaviorInfo,
  ViewTrendResult,
} from './overview.dto'

/**
 * 网盘概览：
 * - 容量/文件数来自对象存储实时聚合
 * - 浏览/上传/下载、成员统计来自平台操作日志（sys_operation_log，module='file'）
 * - 文件类型统计来自文件元数据表 netdisk_file
 */
@Injectable()
export class NetDiskOverviewService {
  constructor(
    private readonly minio: MinioService,
    @InjectRepository(OperationLogEntity)
    private readonly operationLogRepository: Repository<OperationLogEntity>,
    @InjectRepository(NetdiskFileEntity)
    private readonly netdiskFileRepository: Repository<NetdiskFileEntity>,
  ) {}

  /** 入口统一由团队管理权限保护；固定文件模块，不沿用系统日志的个人/部门范围。 */
  async getOperations(dto: StatQueryDto): Promise<Pagination<OverviewOperationItem>> {
    const query = this.operationLogRepository.createQueryBuilder('operation')
      .select(['operation.id', 'operation.createdAt', 'operation.operatorName', 'operation.action', 'operation.targetName'])
      .where('operation.module = :module', { module: 'file' })

    if (dto.keyword?.trim())
      query.andWhere('operation.operatorName ILIKE :keyword', { keyword: `%${dto.keyword.trim()}%` })
    if (dto.start && dto.end) {
      query.andWhere('operation.createdAt >= :start', { start: `${dto.start} 00:00:00` })
      query.andWhere('operation.createdAt <= :end', { end: `${dto.end} 23:59:59` })
    }
    query.orderBy('operation.createdAt', 'DESC').addOrderBy('operation.id', 'DESC')
    return paginate(query, {
      page: Math.max(dto.page ?? 1, 1),
      pageSize: Math.min(Math.max(dto.pageSize ?? 10, 1), 100),
    })
  }

  /** 当前已使用容量 */
  async getSpace(): Promise<SpaceInfo> {
    const { size } = await this.minio.aggregate(NETDISK_ROOT)
    return {
      times: [dayjs().date()],
      datas: [size],
    }
  }

  /** 当前文件数量 */
  async getCount(): Promise<CountInfo> {
    const { count } = await this.minio.aggregate(NETDISK_ROOT)
    return {
      times: [dayjs().date()],
      datas: [count],
    }
  }

  /** 外网流出流量：对象存储未开启计量，返回空趋势 */
  async getFlow(): Promise<FlowInfo> {
    return { times: [], datas: [] }
  }

  /** GET 请求次数：对象存储未开启计量，返回空趋势 */
  async getHit(): Promise<HitInfo> {
    return { times: [], datas: [] }
  }

  /** 时间范围条件（start/end 为 YYYY-MM-DD，未传时不限制日期） */
  private appendTimeRange(
    clauses: string[],
    params: any[],
    start?: string,
    end?: string,
  ): void {
    if (start && end) {
      params.push(`${start} 00:00:00`)
      clauses.push(`created_at >= $${params.length}`)
      params.push(`${end} 23:59:59`)
      clauses.push(`created_at <= $${params.length}`)
    }
  }

  /** 所选日期内浏览/上传/下载汇总（不传日期则为全部） */
  async getViewBehavior(query: { start?: string, end?: string } = {}): Promise<ViewBehaviorInfo> {
    const params: any[] = []
    const clauses = [`module = 'file'`]
    this.appendTimeRange(clauses, params, query.start, query.end)

    const rows = await this.operationLogRepository.query(
      `
      SELECT
        COUNT(*) FILTER (WHERE action = 'view')::int AS "viewCount",
        COUNT(DISTINCT operator_id) FILTER (WHERE action = 'view')::int AS "viewUsers",
        COUNT(*) FILTER (WHERE action = 'upload')::int AS "uploadCount",
        COUNT(*) FILTER (WHERE action = 'download')::int AS "downloadCount"
      FROM sys_operation_log
      WHERE ${clauses.join(' AND ')}
      `,
      params,
    )
    const row = rows[0] ?? {}
    return {
      viewCount: Number(row.viewCount ?? 0),
      viewUsers: Number(row.viewUsers ?? 0),
      uploadCount: Number(row.uploadCount ?? 0),
      downloadCount: Number(row.downloadCount ?? 0),
    }
  }

  /** 所选日期内的浏览趋势（按天） */
  async getViewTrend(query: { start?: string, end?: string } = {}): Promise<ViewTrendResult> {
    const params: any[] = []
    const clauses = [`module = 'file'`, `action = 'view'`]
    this.appendTimeRange(clauses, params, query.start, query.end)

    const rows = await this.operationLogRepository.query(
      `
      SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS date,
             COUNT(*)::int AS count
      FROM sys_operation_log
      WHERE ${clauses.join(' AND ')}
      GROUP BY 1
      ORDER BY 1
      `,
      params,
    )

    return {
      items: rows.map((row: any) => ({ date: row.date, count: Number(row.count) })),
    }
  }

  /** 文件访问排行（所选日期内按浏览次数取前 N） */
  async getFileRanking(
    query: { start?: string, end?: string, limit?: number } = {},
  ): Promise<FileRankingItem[]> {
    const params: any[] = []
    const clauses = [`module = 'file'`, `action = 'view'`, `target_name IS NOT NULL`]
    this.appendTimeRange(clauses, params, query.start, query.end)

    const limit = Math.min(Math.max(query.limit ?? 5, 1), 20)
    params.push(limit)

    const rows = await this.operationLogRepository.query(
      `
      SELECT target_name AS name, COUNT(*)::int AS count
      FROM sys_operation_log
      WHERE ${clauses.join(' AND ')}
      GROUP BY target_name
      ORDER BY count DESC, name ASC
      LIMIT $${params.length}
      `,
      params,
    )

    return rows.map((row: any) => ({ name: row.name, count: Number(row.count) }))
  }

  /** 成员使用统计（分页 + 按成员名搜索） */
  async getMemberStats(dto: StatQueryDto): Promise<MemberStatResult> {
    const page = Math.max(dto.page ?? 1, 1)
    const pageSize = Math.min(Math.max(dto.pageSize ?? 10, 1), 100)
    const keyword = dto.keyword?.trim()
    const params: any[] = []
    const clauses = [`module = 'file'`, `operator_name IS NOT NULL`]
    if (dto.start && dto.end) {
      params.push(`${dto.start} 00:00:00`)
      clauses.push(`created_at >= $${params.length}`)
      params.push(`${dto.end} 23:59:59`)
      clauses.push(`created_at <= $${params.length}`)
    }
    if (keyword) {
      params.push(`%${keyword}%`)
      clauses.push(`operator_name ILIKE $${params.length}`)
    }
    const where = clauses.join(' AND ')

    const items = await this.operationLogRepository.query(
      `
      SELECT operator_name AS "operatorName",
             COUNT(*) FILTER (WHERE action = 'upload')::int AS upload,
             COUNT(*) FILTER (WHERE action = 'download')::int AS download,
             COUNT(*) FILTER (WHERE action = 'view')::int AS view,
             COUNT(*)::int AS total
      FROM sys_operation_log
      WHERE ${where}
      GROUP BY operator_name
      ORDER BY total DESC, operator_name ASC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `,
      [...params, pageSize, (page - 1) * pageSize],
    )

    const totalRows = await this.operationLogRepository.query(
      `SELECT COUNT(DISTINCT operator_name)::int AS total FROM sys_operation_log WHERE ${where}`,
      params,
    )

    return {
      items: items.map((row: any) => ({
        operatorName: row.operatorName,
        upload: Number(row.upload ?? 0),
        download: Number(row.download ?? 0),
        view: Number(row.view ?? 0),
        total: Number(row.total ?? 0),
      })) as MemberStatItem[],
      total: Number(totalRows[0]?.total ?? 0),
      page,
      pageSize,
    }
  }

  /** 文件类型统计（分页 + 按类型搜索） */
  async getTypeStats(dto: StatQueryDto): Promise<TypeStatResult> {
    const page = Math.max(dto.page ?? 1, 1)
    const pageSize = Math.min(Math.max(dto.pageSize ?? 10, 1), 100)
    const keyword = dto.keyword?.trim()
    const like = keyword ? `%${keyword.toLowerCase()}%` : ''

    const statsSql = `
      WITH stats AS (
        SELECT
          CASE
            WHEN path ~ '\\.[^.]+$' THEN lower(substring(path from '\\.([^./]+)$'))
            ELSE ''
          END AS type,
          COUNT(*)::int AS count,
          COALESCE(SUM(size), 0)::bigint AS size
        FROM netdisk_file
        WHERE type = 'file'
        GROUP BY 1
      )
    `

    const items = await this.netdiskFileRepository.query(
      `
      ${statsSql}
      SELECT type, count, size FROM stats
      WHERE ($1 = '' OR type ILIKE $1)
      ORDER BY count DESC, type ASC
      LIMIT $2 OFFSET $3
      `,
      [like, pageSize, (page - 1) * pageSize],
    )

    const totalRows = await this.netdiskFileRepository.query(
      `
      ${statsSql}
      SELECT COUNT(*)::int AS total FROM stats WHERE ($1 = '' OR type ILIKE $1)
      `,
      [like],
    )

    return {
      items: items.map((row: any) => ({
        type: row.type,
        count: Number(row.count ?? 0),
        size: String(row.size ?? '0'),
      })) as TypeStatItem[],
      total: Number(totalRows[0]?.total ?? 0),
      page,
      pageSize,
    }
  }
}
