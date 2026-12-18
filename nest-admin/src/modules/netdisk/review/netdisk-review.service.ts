import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Like, Repository } from 'typeorm'

import { NETDISK_ROOT } from '~/constants/oss.constant'
import { NetdiskFileService } from '~/modules/netdisk/meta/netdisk-file.service'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { MenuService } from '~/modules/system/menu/menu.service'
import { RoleService } from '~/modules/system/role/role.service'
import { UserService } from '~/modules/user/user.service'

import { ReviewItem, ReviewListResult, ReviewQueryDto } from './netdisk-review.dto'
import { NetdiskReviewEntity } from './netdisk-review.entity'
import { reviewPermissions } from './netdisk-review.permissions'

export interface PendingReviewInput {
  name: string
  targetPath: string
  /** 对象在存储桶中的完整 key（文件仍写入目标目录，仅列表中隐藏） */
  reviewKey: string
  size?: number | string
  mimeType?: string
  uploaderId: number
}

/**
 * 文件审核。
 *
 * 普通用户上传的文件仍然直接写入目标目录（对象存储正式路径），
 * 只是团队文件列表会过滤掉 status=pending 的记录；
 * 审核通过后仅解除隐藏，驳回则删除该对象。
 * 列表过滤之外，读取类接口也会校验，避免其他用户通过路径直接访问未审核文件。
 */
@Injectable()
export class NetdiskReviewService {
  constructor(
    @InjectRepository(NetdiskReviewEntity)
    private readonly reviewRepository: Repository<NetdiskReviewEntity>,
    private readonly minio: MinioService,
    private readonly netdiskFileService: NetdiskFileService,
    private readonly roleService: RoleService,
    private readonly userService: UserService,
    private readonly operationLogService: OperationLogService,
    private readonly menuService: MenuService,
  ) {}

  /** 非超管上传需要审核 */
  async needsReview(uid: number): Promise<boolean> {
    const roleIds = await this.roleService.getRoleIdsByUser(uid)
    return !this.roleService.hasAdminRole(roleIds)
  }

  /** 记录一条待审核文件 */
  async createPending(input: PendingReviewInput): Promise<number> {
    const entity = this.reviewRepository.create({
      name: input.name,
      targetPath: input.targetPath,
      reviewKey: input.reviewKey,
      size: input.size === undefined || input.size === null ? null : String(input.size),
      mimeType: input.mimeType,
      uploaderId: input.uploaderId,
      status: 'pending',
    })
    const saved = await this.reviewRepository.save(entity)
    return saved.id
  }

  /** 查询某个完整路径是否处于待审核状态 */
  async getPendingByPath(fullPath: string): Promise<NetdiskReviewEntity | null> {
    return this.reviewRepository
      .createQueryBuilder('review')
      .where('review.status = :status', { status: 'pending' })
      .andWhere(`(review.target_path || review.name) = :fullPath`, { fullPath })
      .getOne()
  }

  /** 批量查询待审核路径（列表过滤用） */
  async getPendingPaths(fullPaths: string[]): Promise<Set<string>> {
    if (fullPaths.length === 0)
      return new Set()

    const rows = await this.reviewRepository
      .createQueryBuilder('review')
      .select(`review.target_path || review.name`, 'fullPath')
      .where('review.status = :status', { status: 'pending' })
      .andWhere(`(review.target_path || review.name) IN (:...paths)`, { paths: fullPaths })
      .getRawMany<{ fullPath: string }>()

    return new Set(rows.map(row => row.fullPath))
  }

  /**
   * 未审核文件对外不可见：上传人本人、管理员及已授权审核员可读取。
   * 文件/目录的读取权限仍由调用方校验，这里只检查待审核状态的可见性。
   * 不满足时按「文件不存在」处理，避免暴露待审核内容的存在性。
   */
  async assertVisible(fullPath: string, user?: IAuthUser): Promise<void> {
    const review = await this.getPendingByPath(fullPath)
    if (!review)
      return
    if (user && review.uploaderId === user.uid)
      return
    if (user && await this.canReview(user.uid))
      return
    throw new NotFoundException('文件不存在')
  }

  /** 审核中的文件禁止重命名/移动/复制，避免绕过列表过滤或丢失审核记录 */
  async assertMutable(fullPath: string): Promise<void> {
    const review = await this.getPendingByPath(fullPath)
    if (review)
      throw new BadRequestException('文件正在审核中，暂不可操作')
  }

  /** 目录操作前检查其下是否有审核中的文件 */
  async assertNoPendingUnder(prefix: string): Promise<void> {
    const count = await this.reviewRepository.count({
      where: { status: 'pending', targetPath: Like(`${prefix}%`) },
    })
    if (count > 0)
      throw new BadRequestException(`目录内有 ${count} 个文件正在审核中，请先完成审核`)
  }

  /** 普通用户强制限制上传人；查询参数不能扩大数据范围。 */
  async list(dto: ReviewQueryDto, user: IAuthUser): Promise<ReviewListResult> {
    const canManage = await this.assertCanAccess(user.uid)

    const page = Math.max(dto.page ?? 1, 1)
    const pageSize = Math.min(Math.max(dto.pageSize ?? 20, 1), 100)
    const status = dto.status ?? 'pending'
    const keyword = dto.keyword?.trim()

    const qb = this.reviewRepository.createQueryBuilder('review')
    if (!canManage)
      qb.andWhere('review.uploaderId = :currentUploaderId', { currentUploaderId: user.uid })
    if (status !== 'all')
      qb.andWhere('review.status = :status', { status })

    if (keyword) {
      const uploaderIds = await this.userService.findIdsByUsernameLike(keyword)
      if (uploaderIds.length > 0) {
        qb.andWhere('(review.name ILIKE :keyword OR review.uploaderId IN (:...uploaderIds))', {
          keyword: `%${keyword}%`,
          uploaderIds,
        })
      }
      else {
        qb.andWhere('review.name ILIKE :keyword', { keyword: `%${keyword}%` })
      }
    }

    if (dto.start)
      qb.andWhere('review.createdAt >= :start', { start: `${dto.start} 00:00:00` })
    if (dto.end)
      qb.andWhere('review.createdAt <= :end', { end: `${dto.end} 23:59:59` })

    const [rows, total] = await qb
      .orderBy('review.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()

    const uploaderIds = [...new Set(rows.map(row => row.uploaderId).filter(id => typeof id === 'number'))]
    const reviewerIds = [
      ...new Set(rows.map(row => row.reviewerId).filter((id): id is number => typeof id === 'number')),
    ]
    const [nameMap, roleMap, reviewerMap] = await Promise.all([
      this.userService.getUsernamesByIds(uploaderIds),
      this.userService.getRoleNamesByIds(uploaderIds),
      this.userService.getUsernamesByIds(reviewerIds),
    ])

    const items: ReviewItem[] = rows.map(row => ({
      id: row.id,
      name: row.name,
      targetPath: row.targetPath,
      size: row.size,
      mimeType: row.mimeType,
      uploaderId: row.uploaderId,
      uploaderName: nameMap.get(row.uploaderId),
      uploaderRole: roleMap.get(row.uploaderId),
      reviewerName: row.reviewerId ? reviewerMap.get(row.reviewerId) : undefined,
      status: row.status,
      remark: row.remark,
      createdAt: row.createdAt,
      reviewedAt: row.reviewedAt,
    }))

    return { items, total, page, pageSize }
  }

  /** 待审核数量（管理端角标用） */
  async pendingCount(user: IAuthUser): Promise<number> {
    const canManage = await this.assertCanAccess(user.uid)
    return this.reviewRepository.count({ where: { status: 'pending', ...(!canManage && { uploaderId: user.uid }) } })
  }

  /** 按审核记录授权读取，不通过放宽团队文件接口绕过目录权限。 */
  async preview(id: number, user: IAuthUser): Promise<{ url: string, size: number }> {
    const canManage = await this.assertCanAccess(user.uid)
    const review = await this.reviewRepository.findOneBy({ id })
    if (!review || (!canManage && review.uploaderId !== user.uid))
      throw new NotFoundException('审核记录不存在')
    if (review.status === 'rejected')
      throw new BadRequestException('已驳回文件不可预览')

    const key = review.status === 'approved' ? `${NETDISK_ROOT}${review.targetPath}${review.name}` : review.reviewKey
    const stat = await this.minio.tryStat(key)
    // 审核记录不是文件快照。对象移动、替换或修改后，不借旧记录读取同路径的新内容。
    const recordedAt = review.reviewedAt ?? review.createdAt
    if (!stat || String(stat.metaData?.['uploader-id']) !== String(review.uploaderId)
      || stat.lastModified.getTime() > new Date(recordedAt).getTime()) {
      throw new NotFoundException('原提交文件已移动或发生变更，请从团队文件查看')
    }

    return { url: await this.minio.getDownloadUrl(key), size: Number(stat.size) }
  }

  /** 审核通过：文件本来就在目标目录，只需解除隐藏并补充文件元数据 */
  async approve(id: number, user: IAuthUser): Promise<void> {
    await this.assertCanReview(user.uid)
    const review = await this.getPending(id)

    const fullPath = `${review.targetPath}${review.name}`
    if (!(await this.minio.exists(`${NETDISK_ROOT}${fullPath}`)))
      throw new NotFoundException('文件已不存在，可能已被删除')

    await this.netdiskFileService.upsert({
      path: fullPath,
      type: 'file',
      size: review.size ?? undefined,
      uploaderId: review.uploaderId,
      putTime: new Date(),
    })

    await this.reviewRepository.update(id, {
      status: 'approved',
      reviewerId: user.uid,
      reviewedAt: new Date(),
    })

    await this.operationLogService.create({
      operatorId: user.uid,
      module: 'file',
      action: 'review',
      targetType: 'file',
      targetName: review.name,
      summary: `审核通过文件 ${review.name}（目录 ${review.targetPath || '根目录'}）`,
    })
  }

  /** 驳回：删除对象并记录审核意见 */
  async reject(id: number, remark: string | undefined, user: IAuthUser): Promise<void> {
    await this.assertCanReview(user.uid)
    const review = await this.getPending(id)

    await this.minio.remove(review.reviewKey).catch(() => {})

    await this.reviewRepository.update(id, {
      status: 'rejected',
      reviewerId: user.uid,
      reviewedAt: new Date(),
      remark: remark || null,
    })

    await this.operationLogService.create({
      operatorId: user.uid,
      module: 'file',
      action: 'review',
      targetType: 'file',
      targetName: review.name,
      summary: `驳回文件 ${review.name}${remark ? `：${remark}` : ''}`,
    })
  }

  async isAdmin(uid: number): Promise<boolean> {
    const roleIds = await this.roleService.getRoleIdsByUser(uid)
    return this.roleService.hasAdminRole(roleIds)
  }

  private async getPending(id: number): Promise<NetdiskReviewEntity> {
    const review = await this.reviewRepository.findOneBy({ id })
    if (!review)
      throw new NotFoundException('审核记录不存在')
    if (review.status !== 'pending')
      throw new BadRequestException('该文件已审核，请刷新列表')
    return review
  }

  private async canReview(uid: number): Promise<boolean> {
    if (await this.isAdmin(uid))
      return true
    // 与角色菜单授权共用同一权限来源；直接查当前授权，撤权后不沿用旧缓存。
    const permissions = await this.menuService.getPermissions(uid)
    return permissions.includes(reviewPermissions.MANAGE)
  }

  /** 返回是否拥有全量管理能力；普通查看权限只允许读取本人记录。 */
  private async assertCanAccess(uid: number): Promise<boolean> {
    if (await this.isAdmin(uid))
      return true
    const permissions = await this.menuService.getPermissions(uid)
    if (permissions.includes(reviewPermissions.MANAGE))
      return true
    if (permissions.includes(reviewPermissions.LIST))
      return false
    throw new ForbiddenException('无文件审核记录查看权限，请联系管理员授权')
  }

  private async assertCanReview(uid: number): Promise<void> {
    if (!(await this.canReview(uid)))
      throw new ForbiddenException('无文件审核权限，请联系管理员授权')
  }
}
