import type { MultipartFile } from '@fastify/multipart'
import type { BucketItemStat } from 'minio'
import type { FilePermissionAction } from '~/modules/netdisk/permission/file-permission.service'

import { extname } from 'node:path'
import { Readable } from 'node:stream'

import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { isEmpty } from 'lodash'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { NETDISK_COPY_SUFFIX, NETDISK_DELIMITER, NETDISK_HANDLE_MAX_ITEM, NETDISK_LIMIT, NETDISK_ROOT, NETDISK_TEXT_EDIT_MAX_SIZE } from '~/constants/oss.constant'
import { NetdiskFileMetaInput, NetdiskFileService } from '~/modules/netdisk/meta/netdisk-file.service'
import { FilePermissionService } from '~/modules/netdisk/permission/file-permission.service'
import { NetdiskReviewService } from '~/modules/netdisk/review/netdisk-review.service'
import { decodeMetaValue, MinioService } from '~/modules/netdisk/storage/minio.service'
import { OperationLogService } from '~/modules/system/log/services/operation-log.service'
import { AccountInfo } from '~/modules/user/user.model'
import { UserService } from '~/modules/user/user.service'

import { generateRandomValue } from '~/utils'

import { FolderTreeNode, SFileInfo, SFileInfoDetail, SFileList, UploadResult } from './manage.class'
import { DownloadBatchItem, FileOpItem, GetRecentFilesDto } from './manage.dto'
import { createZipStream, ZipEntrySource } from './zip-stream'

const COPY_MOVE_CONCURRENCY = 8

/** 目录列表并发计算数量 */
const DIR_TIME_CONCURRENCY = 4

/**
 * 目录「更新时间」缓存时长。
 * 内容变更操作会主动失效；TTL 仅兜底覆盖跨服务改动（如审核驳回删除对象）。
 */
const DIR_UPDATE_TIME_TTL = 30_000

/**
 * 业务元数据白名单。
 * 注意：写入时 key 形如 x-amz-meta-mark，但 minio-js 读回 statObject().metaData 时
 * 自定义元数据的 key 不带 x-amz-meta- 前缀，因此这里按白名单取，避免把
 * content-type / etag 等系统 header 误当成业务元数据回写。
 */
const USER_METADATA_KEYS = ['uploader-id', 'put-time', 'mark']

/** 权限动作对应的提示文案 */
const ACTION_LABELS: Record<FilePermissionAction, string> = {
  canRead: '查看',
  canUpdate: '编辑',
  canDelete: '删除',
  canMove: '移动',
}

const MIME_TYPE_MAP: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

/** 支持在线预览与编辑的文本扩展名 */
const TEXT_EXTENSIONS = new Set([
  'txt',
  'text',
  'md',
  'markdown',
  'json',
  'xml',
  'yml',
  'yaml',
  'csv',
  'log',
  'ini',
  'conf',
  'env',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'vue',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'py',
  'java',
  'go',
  'rs',
  'php',
  'rb',
  'c',
  'h',
  'cpp',
  'sql',
  'sh',
  'bat',
  'ps1',
  'toml',
])

function guessMimeType(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return MIME_TYPE_MAP[ext] ?? 'application/octet-stream'
}

/** 限制并发，避免批量操作打满对象存储连接 */
async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  handler: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items]
  const workerCount = Math.min(limit, queue.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const item = queue.shift()
        if (item === undefined)
          break
        await handler(item)
      }
    }),
  )
}

@Injectable()
export class NetDiskManageService {
  /** 目录树缓存（上传目标选择用），避免每次打开弹窗都全量列举对象 */
  private folderTreeCache: { at: number, dirs: string[] } | null = null

  /** 目录「更新时间」缓存（完整对象 key → 最近一次计算结果），避免列表页反复递归列举目录 */
  private dirUpdateTimeCache = new Map<string, { at: number, time: Date }>()

  constructor(
    private readonly minio: MinioService,
    private readonly userService: UserService,
    private readonly filePermissionService: FilePermissionService,
    private readonly netdiskFileService: NetdiskFileService,
    private readonly netdiskReviewService: NetdiskReviewService,
    private readonly operationLogService: OperationLogService,
  ) {}

  /**
   * 校验当前用户对某个文件/目录是否具备指定操作权限
   * 未配置任何权限时默认放行，超级管理员不做限制
   */
  private async assertPermission(
    user: IAuthUser,
    path: string,
    action: FilePermissionAction,
  ): Promise<void> {
    const roleIds = await this.filePermissionService.getLimitedRoleIds(user?.uid)
    if (roleIds === null)
      return

    const allowed = await this.filePermissionService.checkAction(roleIds, path, action)
    if (!allowed)
      throw new ForbiddenException(`无该文件或目录的${ACTION_LABELS[action]}权限`)
  }

  /** 获取用户受限角色列表，超管返回 null */
  private async getLimitedRoleIds(user?: IAuthUser): Promise<number[] | null> {
    if (!user)
      return null
    return this.filePermissionService.getLimitedRoleIds(user.uid)
  }

  get maxFileSize(): number {
    return this.minio.maxFileSize
  }

  /**
   * 获取文件列表
   * @param prefix 当前文件夹路径，搜索模式下会被忽略
   * @param marker 下一页标识
   * @param skey 搜索关键字
   */
  async getFileList(prefix = '', marker = '', skey = '', user?: IAuthUser): Promise<SFileList> {
    const searching = !isEmpty(skey)
    const rootKey = this.resolveKey(prefix)

    const page = await this.minio.listPage(searching ? NETDISK_ROOT : rootKey, {
      continuationToken: marker,
      delimiter: searching ? '' : NETDISK_DELIMITER,
      maxKeys: searching ? NETDISK_HANDLE_MAX_ITEM : NETDISK_LIMIT,
    })

    const fileList: SFileInfo[] = []

    // 目录：由 delimiter 分组产生，搜索模式下不分页分组
    if (!searching) {
      for (const dirPath of page.prefixes) {
        fileList.push({
          id: generateRandomValue(10),
          name: dirPath.slice(0, -1).slice(rootKey.length),
          type: 'dir',
        })
      }
    }

    for (const item of page.objects) {
      const relativeKey = item.key.slice(NETDISK_ROOT.length)
      const segments = relativeKey.split(NETDISK_DELIMITER)
      const name = segments.pop() as string

      if (searching) {
        if (item.key.endsWith(NETDISK_DELIMITER)) {
          // 目录占位对象：netdisk/a/b/ 表示目录 b
          const dirName = segments.pop()
          if (!dirName || !dirName.includes(skey))
            continue
          fileList.push({
            id: generateRandomValue(10),
            name: dirName,
            type: 'dir',
            belongTo: segments.join(NETDISK_DELIMITER),
          })
        }
        else if (name && name.includes(skey)) {
          fileList.push({
            id: generateRandomValue(10),
            name,
            type: 'file',
            fsize: String(item.size),
            mimeType: guessMimeType(name),
            putTime: item.lastModified,
            belongTo: segments.join(NETDISK_DELIMITER),
          })
        }
      }
      else {
        // 目录占位对象已由 commonPrefixes 处理
        if (!name || item.key.endsWith(NETDISK_DELIMITER))
          continue
        fileList.push({
          id: generateRandomValue(10),
          name,
          type: 'file',
          fsize: String(item.size),
          mimeType: guessMimeType(name),
          putTime: item.lastModified,
        })
      }
    }

    // 按「查看」权限过滤不可见的文件与目录
    const roleIds = await this.getLimitedRoleIds(user)
    const visibleList = roleIds === null
      ? fileList
      : await this.filePermissionService.filterReadable<SFileInfo>(
          fileList,
          roleIds,
          item => this.resolveItemPath(item, prefix, searching),
        )

    // 过滤待审核文件：对象已在目标目录，管理员通过前不在列表中展示
    const reviewingPaths = await this.netdiskReviewService.getPendingPaths(
      visibleList
        .filter(item => item.type === 'file')
        .map(item => this.resolveItemPath(item, prefix, searching)),
    )
    const displayList = reviewingPaths.size === 0
      ? visibleList
      : visibleList.filter(item =>
          item.type !== 'file'
          || !reviewingPaths.has(this.resolveItemPath(item, prefix, searching)),
        )

    // 目录「更新时间」= 目录内全部对象（含子目录）的最近更新时间；
    // 空目录回退为占位对象自身的创建时间，列表「更新时间」列据此展示
    const dirItems = displayList.filter(item => item.type === 'dir')
    if (dirItems.length > 0) {
      await runWithConcurrency(dirItems, DIR_TIME_CONCURRENCY, async (item) => {
        item.putTime = await this.resolveDirUpdateTime(
          this.resolveKey(this.resolveItemPath(item, prefix, searching)),
        )
      })
    }

    // 回填上传人：元数据表按 path 批量查询，避免逐对象 statObject
    await this.attachUploaders(displayList, prefix, searching)

    return {
      list: displayList,
      marker: page.nextToken,
    }
  }

  /**
   * 最近上传的文件（轻量选取用）：基于元数据表按 put_time 倒序，
   * 复用文件列表的查看权限、待审核过滤与上传人回填，不额外读取 MinIO。
   */
  async getRecentFiles(dto: GetRecentFilesDto, user?: IAuthUser): Promise<SFileList> {
    const keyword = (dto.key ?? '').trim()
    const rows = await this.netdiskFileService.listRecentDocx(keyword, dto.limit ?? 5)

    const fileList: SFileInfo[] = rows.map((row) => {
      const segments = row.path.split(NETDISK_DELIMITER)
      const name = segments.pop() as string
      return {
        id: String(row.id),
        name,
        type: 'file',
        fsize: row.size,
        mimeType: guessMimeType(name),
        putTime: row.putTime,
        belongTo: segments.join(NETDISK_DELIMITER),
      }
    })

    // 与列表口径一致：按「查看」权限过滤，并排除待审核文件
    const roleIds = await this.getLimitedRoleIds(user)
    const visibleList = roleIds === null
      ? fileList
      : await this.filePermissionService.filterReadable<SFileInfo>(
          fileList,
          roleIds,
          item => this.resolveItemPath(item, '', true),
        )
    const reviewingPaths = await this.netdiskReviewService.getPendingPaths(
      visibleList.map(item => this.resolveItemPath(item, '', true)),
    )
    const displayList = reviewingPaths.size === 0
      ? visibleList
      : visibleList.filter(item => !reviewingPaths.has(this.resolveItemPath(item, '', true)))

    await this.attachUploaders(displayList, '', true)

    return { list: displayList, marker: '' }
  }

  /** 列表项对应的相对路径（目录以 / 结尾） */
  private resolveItemPath(item: SFileInfo, prefix: string, searching: boolean): string {
    const basePath = searching
      ? (item.belongTo ? `${item.belongTo}${NETDISK_DELIMITER}` : '')
      : prefix
    return item.type === 'dir'
      ? `${basePath}${item.name}${NETDISK_DELIMITER}`
      : `${basePath}${item.name}`
  }

  /** 批量补齐上传人用户名；元数据缺失时保持为空，不影响列表 */
  private async attachUploaders(items: SFileInfo[], prefix: string, searching: boolean): Promise<void> {
    if (items.length === 0)
      return

    try {
      const metaMap = await this.netdiskFileService.listByPaths(
        items.map(item => this.resolveItemPath(item, prefix, searching)),
      )
      if (metaMap.size === 0)
        return

      const uploaderIds = [...new Set(
        [...metaMap.values()]
          .map(meta => meta.uploaderId)
          .filter((id): id is number => typeof id === 'number'),
      )]
      if (uploaderIds.length === 0)
        return

      const nameMap = await this.userService.getUsernamesByIds(uploaderIds)
      for (const item of items) {
        const meta = metaMap.get(this.resolveItemPath(item, prefix, searching))
        item.uploader = meta?.uploaderId ? nameMap.get(meta.uploaderId) : undefined
      }
    }
    catch {
      // 元数据缺失/表未就绪不影响文件列表展示
    }
  }

  /**
   * 目录最近更新时间：取目录内全部对象（含子目录内对象）的最近 lastModified；
   * 空目录回退为占位对象自身的 lastModified（即创建时间）。
   */
  private async resolveDirUpdateTime(dirKey: string): Promise<Date> {
    const cached = this.dirUpdateTimeCache.get(dirKey)
    if (cached && Date.now() - cached.at < DIR_UPDATE_TIME_TTL)
      return cached.time

    const objects = await this.minio.listAll(dirKey)
    let time = new Date(0)
    for (const object of objects) {
      if (object.lastModified > time)
        time = object.lastModified
    }

    // 目录下无任何对象时的兜底（正常列表项不会出现，防御直接操作对象存储的场景）
    if (objects.length === 0) {
      const stat = await this.minio.tryStat(dirKey).catch(() => null)
      if (stat)
        time = stat.lastModified
    }

    this.dirUpdateTimeCache.set(dirKey, { at: Date.now(), time })
    return time
  }

  /** 内容变更后失效目录更新时间缓存 */
  invalidateDirUpdateTimeCache(): void {
    this.dirUpdateTimeCache.clear()
  }

  /**
   * 获取文件信息
   */
  async getFileInfo(name: string, path: string, user?: IAuthUser): Promise<SFileInfoDetail> {
    await this.assertPermission(user, `${path}${name}`, 'canRead')
    await this.netdiskReviewService.assertVisible(`${path}${name}`, user)

    // 浏览埋点：概览页的「浏览次数 / 浏览用户 / 浏览趋势 / 访问排行」基于该日志
    if (user) {
      this.operationLogService.create({
        operatorId: user.uid,
        module: 'file',
        action: 'view',
        targetType: 'file',
        targetName: name,
        summary: `浏览文件 ${name}`,
      }).catch(() => {})
    }

    const key = this.resolveKey(`${path}${name}`)
    const stat = await this.minio.tryStat(key)
    if (!stat)
      throw new NotFoundException('文件不存在')

    const detailInfo: SFileInfoDetail = {
      fsize: stat.size,
      // S3 的 ETag 并不等于 MD5（且分片上传时带 -N 后缀），此处仅作唯一标识
      hash: stat.etag,
      md5: '',
      mimeType: this.getContentType(stat) ?? guessMimeType(name),
      type: 0,
      putTime: stat.lastModified,
      uploader: '',
      mark: this.getMeta(stat, 'mark') ?? '',
    }

    const uploaderId = this.getMeta(stat, 'uploader-id')
    if (!uploaderId)
      return detailInfo

    try {
      const user: AccountInfo = await this.userService.getAccountInfo(
        Number.parseInt(uploaderId),
      )
      if (!isEmpty(user))
        detailInfo.uploader = user.username
    }
    catch {
      // 上传人可能已被删除，忽略即可
    }

    return detailInfo
  }

  /**
   * 读取文本文件内容（在线预览 / 编辑）
   * 非文本或超过 1MB 时 editable=false，由前端提示改为下载查看
   */
  async getFileContent(name: string, path: string, user?: IAuthUser): Promise<{ content: string, editable: boolean }> {
    await this.assertPermission(user, `${path}${name}`, 'canRead')
    await this.netdiskReviewService.assertVisible(`${path}${name}`, user)

    const key = this.resolveKey(`${path}${name}`)
    const stat = await this.minio.tryStat(key)
    if (!stat)
      throw new NotFoundException('文件不存在')

    if (!this.isTextFile(name) || Number(stat.size) > NETDISK_TEXT_EDIT_MAX_SIZE)
      return { content: '', editable: false }

    const buffer = await this.minio.getBuffer(key)
    return { content: buffer.toString('utf8'), editable: true }
  }

  /**
   * 保存文本文件内容（覆盖写）
   * 保留上传人、备注等自定义元数据，只替换正文
   */
  async saveFileContent(name: string, path: string, content: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, `${path}${name}`, 'canUpdate')

    const key = this.resolveKey(`${path}${name}`)
    const stat = await this.minio.tryStat(key)
    if (!stat)
      throw new NotFoundException('文件不存在')

    if (!this.isTextFile(name))
      throw new BadRequestException('仅支持在线编辑文本文件')

    const buffer = Buffer.from(content ?? '', 'utf8')
    if (buffer.length > NETDISK_TEXT_EDIT_MAX_SIZE)
      throw new BadRequestException('文本内容超出 1MB 上限，请下载后编辑再上传')

    await this.minio.put(key, buffer, buffer.length, {
      userMetadata: this.pickUserMetadata(stat),
      contentType: this.getContentType(stat) ?? guessMimeType(name),
    })
    this.invalidateDirUpdateTimeCache()

    await this.netdiskFileService.upsert({
      path: `${path}${name}`,
      type: 'file',
      size: buffer.length,
    })

    await this.operationLogService.create({
      operatorId: user?.uid ?? 0,
      module: 'file',
      action: 'edit',
      targetType: 'file',
      targetName: name,
      summary: `编辑文件内容 ${name}`,
    })
  }

  private isTextFile(name: string): boolean {
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    return TEXT_EXTENSIONS.has(ext)
  }

  /**
   * 修改文件元数据（目前用于文件备注）
   */
  async changeFileHeaders(
    name: string,
    path: string,
    headers: { [k: string]: string },
    user?: IAuthUser,
  ): Promise<void> {
    await this.assertPermission(user, `${path}${name}`, 'canUpdate')

    const key = this.resolveKey(`${path}${name}`)
    const stat = await this.minio.tryStat(key)
    if (!stat)
      throw new NotFoundException('文件不存在')

    // S3 不支持原地修改元数据，需要 copy 到自身并以 REPLACE 方式覆盖
    const userMetadata = this.pickUserMetadata(stat)
    Object.assign(userMetadata, headers)

    await this.minio.copy(key, key, {
      userMetadata,
      contentType: this.getContentType(stat),
      replaceMetadata: true,
    })
    this.invalidateDirUpdateTimeCache()
  }

  /**
   * 创建文件夹（上传一个空对象占位，S3 无真实目录）
   */
  async createDir(dirName: string, user?: IAuthUser): Promise<void> {
    const path = dirName.endsWith(NETDISK_DELIMITER) ? dirName : `${dirName}${NETDISK_DELIMITER}`
    await this.assertPermission(user, path, 'canUpdate')

    const key = this.resolveKey(path)
    await this.minio.put(key, Buffer.alloc(0), 0)
    this.invalidateDirUpdateTimeCache()
    await this.netdiskFileService.upsert({
      path,
      type: 'dir',
      uploaderId: user?.uid,
      putTime: new Date(),
    })

    await this.operationLogService.create({
      operatorId: user?.uid ?? 0,
      module: 'file',
      action: 'mkdir',
      targetType: 'file',
      targetName: dirName,
      summary: `创建文件夹 ${dirName}`,
    })
  }

  /**
   * 检查文件是否存在，同可检查目录
   */
  async checkFileExist(filePath: string): Promise<boolean> {
    return this.minio.exists(this.resolveKey(filePath))
  }

  /**
   * 上传目标目录树。
   * 需要审核的普通用户：所有目录都可以提交审核，全部返回；
   * 管理员（直接生效）：只返回自己有编辑权限的目录，父级仅用于展示。
   */
  async getFolderTree(user?: IAuthUser): Promise<FolderTreeNode[]> {
    const dirs = await this.listAllDirs()
    if (dirs.length === 0)
      return []

    let allowed = new Set<string>(dirs)
    if (user) {
      const needReview = await this.netdiskReviewService.needsReview(user.uid)
      if (!needReview) {
        const effective = await this.filePermissionService.getEffectiveForPaths(dirs, user.uid)
        allowed = new Set(effective.filter(item => item.canUpdate).map(item => item.path))
      }
    }

    // 保留有权限的目录及其祖先，保证树结构完整
    const keep = new Set<string>()
    for (const path of allowed) {
      let current = path
      while (current && !keep.has(current)) {
        keep.add(current)
        const trimmed = current.slice(0, -1)
        const index = trimmed.lastIndexOf(NETDISK_DELIMITER)
        current = index >= 0 ? trimmed.slice(0, index + 1) : ''
      }
    }

    const nodes = new Map<string, FolderTreeNode>()
    const roots: FolderTreeNode[] = []
    for (const path of [...keep].sort((a, b) => a.localeCompare(b))) {
      const name = path.slice(0, -1).split(NETDISK_DELIMITER).pop() || path
      const node: FolderTreeNode = {
        title: name,
        value: path,
        key: path,
        disabled: !allowed.has(path),
        children: [],
      }
      nodes.set(path, node)

      const trimmed = path.slice(0, -1)
      const index = trimmed.lastIndexOf(NETDISK_DELIMITER)
      const parent = index >= 0 ? nodes.get(trimmed.slice(0, index + 1)) : undefined
      if (parent && parent.children)
        parent.children.push(node)
      else
        roots.push(node)
    }

    // 去掉空 children，避免 TreeSelect 显示无用展开箭头
    const prune = (list: FolderTreeNode[]) => {
      for (const node of list) {
        if (node.children && node.children.length === 0)
          delete node.children
        else if (node.children)
          prune(node.children)
      }
    }
    prune(roots)

    return roots
  }

  /** 列举团队文件中出现过的全部目录（60s 内存缓存） */
  private async listAllDirs(): Promise<string[]> {
    if (this.folderTreeCache && Date.now() - this.folderTreeCache.at < 60_000)
      return this.folderTreeCache.dirs

    const objects = await this.minio.listAll(this.resolveKey(''))
    const dirs = new Set<string>()
    for (const object of objects) {
      const relative = object.key.slice(NETDISK_ROOT.length)
      const segments = relative.split(NETDISK_DELIMITER)
      segments.pop()
      let prefix = ''
      for (const segment of segments) {
        if (!segment)
          continue
        prefix += `${segment}${NETDISK_DELIMITER}`
        dirs.add(prefix)
      }
    }

    const result = [...dirs].sort((a, b) => a.localeCompare(b))
    this.folderTreeCache = { at: Date.now(), dirs: result }
    return result
  }

  /**
   * 上传文件（后端中转，流式写入对象存储）
   */
  async uploadFile(
    file: MultipartFile,
    dirPath: string,
    user: IAuthUser,
    sizeHint?: number,
  ): Promise<UploadResult> {
    const needReview = await this.netdiskReviewService.needsReview(user.uid)

    // 需要审核的普通用户不受目录编辑权限限制：上传只是提交审核，
    // 管理员通过后文件才会出现在团队文件里；管理员直传仍需目录可编辑。
    if (!needReview)
      await this.assertPermission(user, dirPath, 'canUpdate')

    const fileName = file.filename
    const name = fileName.split(/[/\\]/).pop() as string
    const relativePath = `${dirPath}${name}`
    const key = this.resolveKey(relativePath)

    // 原七牛使用 insertOnly 禁止覆盖，这里保持同样的语义
    if (await this.minio.exists(key)) {
      const pending = await this.netdiskReviewService.getPendingByPath(relativePath)
      if (pending)
        throw new BadRequestException('同名文件正在审核中，请等待审核结果')
      throw new BusinessException(ErrorEnum.OSS_UPLOAD_FILE_EXIST)
    }

    // 普通用户上传同样写入目标目录，只是列表中先隐藏，管理员通过后才展示
    const storageKey = key

    const userMetadata: Record<string, string> = {
      'uploader-id': String(user.uid),
      'put-time': String(Date.now()),
    }

    // 前端传入的文件大小仅用于选择上传策略（超过单次 PUT 上限时走分片），
    // 真实大小由 multipart limits 兜底，不依赖该值做安全校验
    const size = Number(sizeHint)
    const objectSize = Number.isFinite(size) && size > 0 && size <= this.maxFileSize
      ? size
      : undefined

    try {
      await this.minio.put(storageKey, file.file, objectSize, {
        userMetadata,
        contentType: file.mimetype || guessMimeType(name),
      })
    }
    catch (error) {
      if (this.isFileTooLarge(error))
        throw new Error(`文件大小超出限制（最大 ${(this.maxFileSize / 1024 / 1024).toFixed(0)}MB）`)
      // 上传中断时清理可能产生的残留对象与分片
      await this.minio.remove(storageKey).catch(() => {})
      await this.minio.removeIncompleteUpload(storageKey).catch(() => {})
      throw error
    }

    // 对象已写入目标目录，目录「最近更新」随之变化
    this.invalidateDirUpdateTimeCache()

    const stat = await this.minio.tryStat(storageKey).catch(() => null)

    if (needReview) {
      const reviewId = await this.netdiskReviewService.createPending({
        name,
        targetPath: dirPath,
        reviewKey: storageKey,
        size: stat?.size ?? objectSize,
        mimeType: file.mimetype || guessMimeType(name),
        uploaderId: user.uid,
      })

      await this.operationLogService.create({
        operatorId: user?.uid ?? 0,
        module: 'file',
        action: 'upload',
        targetType: 'file',
        targetName: name,
        summary: `提交文件审核 ${name}（目录 ${dirPath || '根目录'}）`,
      })

      return { name, path: '', pending: true, reviewId }
    }

    // 管理员直传：上传人落库，文件列表无需逐对象 HEAD 读取 x-amz-meta
    await this.netdiskFileService.upsert({
      path: relativePath,
      type: 'file',
      size: stat?.size ?? objectSize,
      uploaderId: user?.uid,
      putTime: new Date(),
    })

    await this.operationLogService.create({
      operatorId: user?.uid ?? 0,
      module: 'file',
      action: 'upload',
      targetType: 'file',
      targetName: name,
      summary: `上传文件 ${name} 到 ${dirPath || '根目录'}`,
    })

    return { name, path: key }
  }

  /**
   * 重命名文件
   * @param dir 文件路径
   * @param name 文件名称
   */
  async renameFile(dir: string, name: string, toName: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, `${dir}${name}`, 'canMove')
    await this.netdiskReviewService.assertMutable(`${dir}${name}`)
    if (extname(name) !== extname(toName))
      throw new BadRequestException('文件后缀不能修改，请仅修改文件名称')
    await this.minio.move(this.resolveKey(`${dir}${name}`), this.resolveKey(`${dir}${toName}`))
    this.invalidateDirUpdateTimeCache()
    await this.filePermissionService.renamePath(`${dir}${name}`, `${dir}${toName}`)
    await this.netdiskFileService.renamePath(`${dir}${name}`, `${dir}${toName}`)
  }

  /**
   * 移动文件
   */
  async moveFile(dir: string, toDir: string, name: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, `${dir}${name}`, 'canMove')
    await this.netdiskReviewService.assertMutable(`${dir}${name}`)
    await this.minio.move(this.resolveKey(`${dir}${name}`), this.resolveKey(`${toDir}${name}`))
    this.invalidateDirUpdateTimeCache()
    await this.filePermissionService.renamePath(`${dir}${name}`, `${toDir}${name}`)
    await this.netdiskFileService.renamePath(`${dir}${name}`, `${toDir}${name}`)
  }

  /**
   * 复制文件
   */
  async copyFile(dir: string, toDir: string, name: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, toDir, 'canUpdate')
    await this.netdiskReviewService.assertMutable(`${dir}${name}`)

    const ext = name.includes('.') ? `.${name.split('.').pop()}` : ''
    const baseName = ext ? name.slice(0, -ext.length) : name
    const toName = `${baseName}${NETDISK_COPY_SUFFIX}${ext}`
    await this.minio.copy(this.resolveKey(`${dir}${name}`), this.resolveKey(`${toDir}${toName}`))
    this.invalidateDirUpdateTimeCache()

    // 复制保留原上传人（对象存储 COPY 默认保留自定义元数据）
    const srcMeta = await this.netdiskFileService.getByPath(`${dir}${name}`)
    await this.netdiskFileService.upsert({
      path: `${toDir}${toName}`,
      type: 'file',
      size: srcMeta?.size,
      uploaderId: srcMeta?.uploaderId ?? user?.uid,
      putTime: new Date(),
    })
  }

  /**
   * 重命名文件夹
   */
  async renameDir(path: string, name: string, toName: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, `${path}${name}${NETDISK_DELIMITER}`, 'canMove')
    await this.netdiskReviewService.assertNoPendingUnder(`${path}${name}${NETDISK_DELIMITER}`)

    const srcPrefix = this.resolveKey(`${path}${name}${NETDISK_DELIMITER}`)
    const destPrefix = this.resolveKey(`${path}${toName}${NETDISK_DELIMITER}`)
    if (srcPrefix === destPrefix)
      return

    const objects = await this.minio.listAll(srcPrefix)
    await runWithConcurrency(objects, COPY_MOVE_CONCURRENCY, async (item) => {
      const destKey = `${destPrefix}${item.key.slice(srcPrefix.length)}`
      await this.minio.copy(item.key, destKey)
    })
    await this.minio.removeMany(objects.map(item => item.key))
    this.invalidateDirUpdateTimeCache()

    // 目录重命名后同步其下所有权限记录
    await this.filePermissionService.renamePathPrefix(
      `${path}${name}${NETDISK_DELIMITER}`,
      `${path}${toName}${NETDISK_DELIMITER}`,
    )
    await this.filePermissionService.renamePath(
      `${path}${name}${NETDISK_DELIMITER}`,
      `${path}${toName}${NETDISK_DELIMITER}`,
    )
    await this.netdiskFileService.renamePathPrefix(
      `${path}${name}${NETDISK_DELIMITER}`,
      `${path}${toName}${NETDISK_DELIMITER}`,
    )
  }

  /**
   * 获取文件下载地址（预签名 URL 或公网域名）
   * @param key 文件相对路径
   */
  async getDownloadLink(
    key: string,
    user?: IAuthUser,
    options: { preview?: boolean } = {},
  ): Promise<string> {
    await this.assertPermission(user, key, 'canRead')
    await this.netdiskReviewService.assertVisible(key, user)
    const objectKey = this.resolveKey(key)
    // 附件下载：由存储层在签名里带 response-content-disposition，前端不再拼参数（会破坏签名）
    const url = await this.minio.getDownloadUrl(objectKey, {
      filename: objectKey.split('/').pop() || undefined,
      inline: options.preview === true,
    })
    // 预览、缩略图也会调用本接口取签名地址，只有真实下载才写操作日志；
    // 概览页的「下载次数 / 成员下载统计 / 文件操作记录」都依赖 action=download。
    if (!options.preview)
      await this.logDownload(user, key)
    return url
  }

  /** 在线预览：只读签名地址，不写下载审计；预览权限与查看权限一致 */
  async getPreviewLink(key: string, user?: IAuthUser): Promise<string> {
    await this.assertPermission(user, key, 'canRead')
    await this.netdiskReviewService.assertVisible(key, user)
    const objectKey = this.resolveKey(key)
    const url = await this.minio.getDownloadUrl(objectKey, {
      filename: objectKey.split('/').pop() || undefined,
      inline: true,
    })
    return url
  }

  /** 批量下载：按选中的文件列表生成一个 ZIP 流，避免浏览器拦截连续自动下载 */
  async createDownloadZip(items: DownloadBatchItem[], user?: IAuthUser) {
    const entries: ZipEntrySource[] = []
    const failed: string[] = []
    const usedKeys = new Set<string>()

    for (const item of items) {
      const key = `${item.path}${item.name}`
      if (usedKeys.has(key))
        continue
      usedKeys.add(key)
      try {
        await this.assertPermission(user, key, 'canRead')
        await this.netdiskReviewService.assertVisible(key, user)
        const objectKey = this.resolveKey(key)
        const stat = await this.minio.tryStat(objectKey)
        if (!stat)
          throw new Error('文件不存在')
        entries.push({
          name: key,
          open: () => this.minio.getObject(objectKey),
        })
        await this.logDownload(user, key)
      }
      catch {
        failed.push(key)
      }
    }

    if (!entries.length)
      throw new BadRequestException('没有可下载的文件，请刷新列表后重试')

    if (failed.length) {
      const content = [
        '以下文件未加入压缩包（无权限、已删除或不在可见范围内）：',
        ...failed,
      ].join('\n')
      entries.push({
        name: '下载失败清单.txt',
        open: async () => Readable.from([Buffer.from(content, 'utf8')]),
      })
    }

    const date = new Date().toISOString().slice(0, 10)
    return {
      stream: createZipStream(entries),
      count: entries.length - (failed.length ? 1 : 0),
      failed: failed.length,
      filename: `团队文件_${date}.zip`,
    }
  }

  /** 写下载审计：概览页统计与「文件操作记录」统一读取 action=download */
  private async logDownload(user: IAuthUser | undefined, key: string) {
    if (!user)
      return
    const filename = key.split('/').pop() || key
    await this.operationLogService.create({
      operatorId: user.uid,
      module: 'file',
      action: 'download',
      targetType: 'file',
      targetName: filename,
      summary: `下载文件 ${filename}`,
      detail: { path: key },
    })
  }

  /**
   * 删除文件
   * @param dir 删除的文件夹目录
   * @param name 文件名
   */
  async deleteFile(dir: string, name: string, user?: IAuthUser): Promise<void> {
    await this.assertPermission(user, `${dir}${name}`, 'canDelete')
    await this.minio.remove(this.resolveKey(`${dir}${name}`))
    this.invalidateDirUpdateTimeCache()
    await this.netdiskFileService.removeByPaths([`${dir}${name}`])
  }

  /**
   * 删除文件夹，含子文件
   * @param fileList 需要操作的文件或文件夹
   * @param dir 文件目录名称
   */
  async deleteMultiFileOrDir(
    fileList: FileOpItem[],
    dir: string,
    user?: IAuthUser,
  ): Promise<void> {
    const keys: string[] = []
    const removedFilePaths: string[] = []
    const removedDirPrefixes: string[] = []

    for (const item of fileList) {
      const itemPath = item.type === 'dir'
        ? `${dir}${item.name}${NETDISK_DELIMITER}`
        : `${dir}${item.name}`

      await this.assertPermission(user, itemPath, 'canDelete')

      if (item.type === 'file') {
        keys.push(this.resolveKey(itemPath))
        removedFilePaths.push(itemPath)
      }
      else {
        const prefix = this.resolveKey(itemPath)
        const objects = await this.minio.listAll(prefix)
        keys.push(...objects.map(o => o.key))
        removedDirPrefixes.push(itemPath)
      }
    }

    await this.minio.removeMany(keys)
    this.invalidateDirUpdateTimeCache()

    // 同步清理权限记录，避免同名文件重建后沿用旧权限
    await this.filePermissionService.removeByPaths(removedFilePaths)
    for (const prefix of removedDirPrefixes)
      await this.filePermissionService.removeByPrefix(prefix)

    // 同步清理文件元数据
    await this.netdiskFileService.removeByPaths(removedFilePaths)
    for (const prefix of removedDirPrefixes)
      await this.netdiskFileService.removeByPrefix(prefix)

    await this.recordBatchOperation('delete', fileList, dir, user)
  }

  /**
   * 复制文件，含文件夹
   */
  async copyMultiFileOrDir(
    fileList: FileOpItem[],
    dir: string,
    toDir: string,
    user?: IAuthUser,
  ): Promise<void> {
    // 复制需要在目标目录具备编辑权限
    await this.assertPermission(user, toDir, 'canUpdate')

    const files = fileList.filter(item => item.type === 'file')
    await runWithConcurrency(files, COPY_MOVE_CONCURRENCY, async (item) => {
      await this.copyFile(dir, toDir, item.name, user)
    })

    const dirs = fileList.filter(item => item.type === 'dir')
    for (const item of dirs) {
      await this.netdiskReviewService.assertNoPendingUnder(`${dir}${item.name}${NETDISK_DELIMITER}`)
      const srcPrefix = this.resolveKey(`${dir}${item.name}${NETDISK_DELIMITER}`)
      const destPrefix = this.resolveKey(`${toDir}${item.name}${NETDISK_COPY_SUFFIX}${NETDISK_DELIMITER}`)
      const objects = await this.minio.listAll(srcPrefix)
      await runWithConcurrency(objects, COPY_MOVE_CONCURRENCY, async (obj) => {
        const destKey = `${destPrefix}${obj.key.slice(srcPrefix.length)}`
        await this.minio.copy(obj.key, destKey)
      })

      // 目录复制：按对象 key 批量复制元数据，保留原上传人
      const srcPrefixRel = `${dir}${item.name}${NETDISK_DELIMITER}`
      const destPrefixRel = `${toDir}${item.name}${NETDISK_COPY_SUFFIX}${NETDISK_DELIMITER}`
      const srcMetas = await this.netdiskFileService.listByPaths(
        objects.map(obj => obj.key.slice(NETDISK_ROOT.length)),
      )
      const copiedMetas: NetdiskFileMetaInput[] = [...srcMetas.values()].map(meta => ({
        path: `${destPrefixRel}${meta.path.slice(srcPrefixRel.length)}`,
        type: meta.type as 'file' | 'dir',
        size: meta.size,
        uploaderId: meta.uploaderId ?? user?.uid,
        putTime: new Date(),
      }))
      // 源目录本身可能没有元数据记录，兜底写入复制后的目录
      if (!copiedMetas.some(meta => meta.path === destPrefixRel)) {
        copiedMetas.push({
          path: destPrefixRel,
          type: 'dir',
          uploaderId: user?.uid,
        })
      }
      await this.netdiskFileService.upsertMany(copiedMetas)
    }

    this.invalidateDirUpdateTimeCache()
    await this.recordBatchOperation('copy', fileList, dir, user, toDir)
  }

  /**
   * 移动文件，含文件夹
   */
  async moveMultiFileOrDir(
    fileList: FileOpItem[],
    dir: string,
    toDir: string,
    user?: IAuthUser,
  ): Promise<void> {
    // 移动需要在目标目录具备编辑权限，且对每个源对象具备移动权限
    await this.assertPermission(user, toDir, 'canUpdate')
    for (const item of fileList) {
      const itemPath = item.type === 'dir'
        ? `${dir}${item.name}${NETDISK_DELIMITER}`
        : `${dir}${item.name}`
      await this.assertPermission(user, itemPath, 'canMove')
    }

    const files = fileList.filter(item => item.type === 'file')
    await runWithConcurrency(files, COPY_MOVE_CONCURRENCY, async (item) => {
      await this.moveFile(dir, toDir, item.name)
    })

    const dirs = fileList.filter(item => item.type === 'dir')
    for (const item of dirs) {
      await this.netdiskReviewService.assertNoPendingUnder(`${dir}${item.name}${NETDISK_DELIMITER}`)
      const srcPrefix = this.resolveKey(`${dir}${item.name}${NETDISK_DELIMITER}`)
      const destPrefix = this.resolveKey(`${toDir}${item.name}${NETDISK_DELIMITER}`)
      // 移动的目录不能是自己或自己的子目录
      if (destPrefix.startsWith(srcPrefix))
        continue

      const objects = await this.minio.listAll(srcPrefix)
      await runWithConcurrency(objects, COPY_MOVE_CONCURRENCY, async (obj) => {
        const destKey = `${destPrefix}${obj.key.slice(srcPrefix.length)}`
        await this.minio.copy(obj.key, destKey)
      })
      await this.minio.removeMany(objects.map(obj => obj.key))

      // 目录移动后同步其下所有权限记录
      await this.filePermissionService.renamePathPrefix(
        `${dir}${item.name}${NETDISK_DELIMITER}`,
        `${toDir}${item.name}${NETDISK_DELIMITER}`,
      )
      await this.netdiskFileService.renamePathPrefix(
        `${dir}${item.name}${NETDISK_DELIMITER}`,
        `${toDir}${item.name}${NETDISK_DELIMITER}`,
      )
    }

    this.invalidateDirUpdateTimeCache()
    await this.recordBatchOperation('cut', fileList, dir, user, toDir)
  }

  /** 操作完成时保存名称快照，不依赖后续可能已被删除或移动的文件元数据。 */
  private async recordBatchOperation(
    action: 'delete' | 'copy' | 'cut',
    fileList: FileOpItem[],
    dir: string,
    user?: IAuthUser,
    toDir?: string,
  ): Promise<void> {
    const names = fileList.map(item => item.name).join(', ')
    const truncate = (value: string, max: number) => {
      const chars = Array.from(value)
      return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : value
    }
    const label = { delete: '删除', copy: '复制', cut: '移动' }[action]
    const summary = `${label}文件/文件夹 ${names}${action === 'delete' ? '' : ` 从 ${dir || '根目录'} 到 ${toDir || '根目录'}`}`
    await this.operationLogService.create({
      operatorId: user?.uid ?? 0,
      module: 'file',
      action,
      targetType: 'file',
      targetName: truncate(names, 200),
      summary: truncate(summary, 500),
      detail: {
        sourceDir: dir,
        ...(action !== 'delete' && { targetDir: toDir }),
        items: fileList.map(item => ({
          name: item.name,
          type: item.type,
          path: `${dir}${item.name}${item.type === 'dir' ? NETDISK_DELIMITER : ''}`,
        })),
      },
    })
  }

  /** 拼接待操作对象在存储桶中的完整 key */
  private resolveKey(path: string): string {
    const normalized = path.replace(/^\/+/, '')
    return `${NETDISK_ROOT}${normalized}`
  }

  private getContentType(stat: BucketItemStat): string | undefined {
    const meta = stat.metaData ?? {}
    return meta['content-type'] ?? meta['Content-Type']
  }

  /** 读取对象自定义元数据（x-amz-meta- 前缀） */
  private getMeta(stat: BucketItemStat, key: string): string | undefined {
    const meta = stat.metaData ?? {}
    const value = meta[`x-amz-meta-${key}`] ?? meta[key]
    if (value === undefined || value === null)
      return undefined
    return decodeMetaValue(String(value))
  }

  private pickUserMetadata(stat: BucketItemStat): Record<string, string> {
    const meta = stat.metaData ?? {}
    const result: Record<string, string> = {}
    for (const key of USER_METADATA_KEYS) {
      const value = meta[`x-amz-meta-${key}`] ?? meta[key]
      if (value !== undefined && value !== null)
        result[key] = String(value)
    }
    return result
  }

  private isFileTooLarge(error: unknown): boolean {
    const err = error as { code?: string, message?: string }
    return err?.code === 'FST_REQ_FILE_TOO_LARGE'
      || err?.code === 'ERR_STREAM_TRUNCATED'
      || !!err?.message?.includes('exceeded')
  }
}
