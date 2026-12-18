import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity'
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'

import { NetdiskFileEntity } from './netdisk-file.entity'

export interface NetdiskFileMetaInput {
  path: string
  type: 'file' | 'dir'
  size?: number | string
  uploaderId?: number
  putTime?: Date
}

/** 网盘文件业务元数据：write-through 维护，列表批量读取 */
@Injectable()
export class NetdiskFileService {
  constructor(
    @InjectRepository(NetdiskFileEntity)
    private readonly fileRepository: Repository<NetdiskFileEntity>,
  ) {}

  /** 写入或更新单个文件/目录的元数据 */
  async upsert(input: NetdiskFileMetaInput): Promise<void> {
    await this.fileRepository.upsert(this.normalize(input), ['path'])
  }

  /** 批量写入或更新 */
  async upsertMany(inputs: NetdiskFileMetaInput[]): Promise<void> {
    if (inputs.length === 0)
      return
    await this.fileRepository.upsert(inputs.map(item => this.normalize(item)), ['path'])
  }

  /** 按路径批量查询，返回 path → 元数据 */
  async listByPaths(paths: string[]): Promise<Map<string, NetdiskFileEntity>> {
    if (paths.length === 0)
      return new Map()

    const rows = await this.fileRepository.find({ where: { path: In([...new Set(paths)]) } })
    return new Map(rows.map(row => [row.path, row]))
  }

  async getByPath(path: string): Promise<NetdiskFileEntity | null> {
    return this.fileRepository.findOne({ where: { path } })
  }

  /**
   * 按上传时间倒序列出最近上传的 .docx 文件（可按路径关键字过滤）。
   * 模板中心选文件用：只给文件、只给 docx，不限制大小。
   */
  async listRecentDocx(keyword = '', limit = 5): Promise<NetdiskFileEntity[]> {
    const qb = this.fileRepository
      .createQueryBuilder('file')
      .where('file.type = :type', { type: 'file' })
      .andWhere('file.path ILIKE :ext', { ext: '%.docx' })
    if (keyword) {
      qb.andWhere('file.path ILIKE :keyword', { keyword: `%${keyword}%` })
    }
    return qb
      .orderBy('file.put_time', 'DESC')
      .take(limit)
      .getMany()
  }

  /** 删除文件/目录后清理其元数据 */
  async removeByPaths(paths: string[]): Promise<void> {
    if (paths.length === 0)
      return
    await this.fileRepository.delete({ path: In(paths) })
  }

  /** 删除目录后清理其下所有元数据 */
  async removeByPrefix(prefix: string): Promise<void> {
    await this.fileRepository
      .createQueryBuilder()
      .delete()
      .where('path LIKE :like', { like: `${prefix}%` })
      .execute()
  }

  /** 文件/目录重命名或移动时同步单条记录 */
  async renamePath(oldPath: string, newPath: string): Promise<void> {
    if (oldPath === newPath)
      return
    // 目标位置可能残留同名记录（历史数据），先清理避免唯一约束冲突
    await this.removeByPaths([newPath])
    await this.fileRepository.update({ path: oldPath }, { path: newPath })
  }

  /** 目录整体重命名或移动时同步其下所有记录 */
  async renamePathPrefix(oldPrefix: string, newPrefix: string): Promise<void> {
    if (oldPrefix === newPrefix)
      return
    await this.fileRepository
      .createQueryBuilder()
      .update(NetdiskFileEntity)
      .set({ path: () => 'REPLACE(path, :oldPrefix, :newPrefix)' })
      .setParameters({ oldPrefix, newPrefix })
      .where('path LIKE :like', { like: `${oldPrefix}%` })
      .execute()
  }

  /**
   * 只带上显式提供的字段：upsert 时未提供的列保持原值
   * （例如仅更新 size 时不能把 uploader_id / put_time 覆盖成 null）
   */
  private normalize(input: NetdiskFileMetaInput): QueryDeepPartialEntity<NetdiskFileEntity> {
    const row: QueryDeepPartialEntity<NetdiskFileEntity> = {
      path: input.path,
      type: input.type,
    }
    if (input.size !== undefined && input.size !== null)
      row.size = String(input.size)
    if (input.uploaderId !== undefined && input.uploaderId !== null)
      row.uploaderId = input.uploaderId
    if (input.putTime !== undefined)
      row.putTime = input.putTime
    return row
  }
}
