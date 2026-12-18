import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import { NETDISK_ROOT } from '~/constants/oss.constant'
import { FilePermissionService } from '~/modules/netdisk/permission/file-permission.service'
import { decodeMetaValue, MinioService } from '~/modules/netdisk/storage/minio.service'
import { MenuService } from '~/modules/system/menu/menu.service'
import { UserService } from '~/modules/user/user.service'
import { PiResourceEntity } from './pi-resource.entity'
import { PiScopeService } from './pi-scope.service'

export interface PiResourceGrant {
  id: string
  hash: string
  size: number
  name: string
  kind: string
  /**
   * 原始对象键（网盘路径）。业务回填时按它把快照里的资源与业务记录的对象键对应起来，
   * 用于定位批量任务中每份输入对应的产物子目录（file-N）。不承载授权语义。
   */
  objectKey: string
  /**
   * 资源归属者（上传者）用户 ID。
   * 评测等业务允许「执行人」与「上传者」不同（管理员代启动课程测评），
   * 授权与读取都按归属者租户定位资源；历史运行快照无此字段时回退到运行用户。
   */
  ownerId?: number
}

const MAX_RESOURCE_SIZE = 200 * 1024 * 1024

function hasUnsafeChar(value: string) {
  return [...value].some(ch => ch.charCodeAt(0) < 0x20 || ch === '\\')
}

@Injectable()
export class PiResourceService {
  constructor(
    @InjectRepository(PiResourceEntity) private readonly resources: Repository<PiResourceEntity>,
    private readonly minio: MinioService,
    private readonly filePermissions: FilePermissionService,
    private readonly users: UserService,
    private readonly scopes: PiScopeService,
    private readonly menus: MenuService,
  ) {}

  private normalizeNetdiskKey(key: string) {
    const normalized = key.startsWith(NETDISK_ROOT) ? key.slice(NETDISK_ROOT.length) : key.replace(/^\/+/, '')
    if (!normalized || normalized.length > 1024 || hasUnsafeChar(normalized)
      || normalized.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new NotFoundException('网盘文件不存在或无权访问')
    }
    return { key: `${NETDISK_ROOT}${normalized}`, path: normalized }
  }

  private async authorizedObject(key: string, userId: number) {
    const normalized = this.normalizeNetdiskKey(key)
    const stat = await this.minio.tryStat(normalized.key)
    if (!stat || stat.size < 0 || stat.size > MAX_RESOURCE_SIZE)
      throw new NotFoundException('网盘文件不存在，或超过 200 MiB 上限')

    const metadata = stat.metaData ?? {}
    const rawUploader = metadata['x-amz-meta-uploader-id'] ?? metadata['uploader-id']
    const uploaderId = decodeMetaValue(rawUploader == null ? '' : String(rawUploader))
    if (uploaderId !== String(userId)) {
      if (!(await this.users.findUserById(userId)))
        throw new NotFoundException('平台用户不存在或已停用')
      const roleIds = await this.filePermissions.getLimitedRoleIds(userId)
      const permission = roleIds === null ? undefined : await this.filePermissions.resolvePermission(roleIds, normalized.path)
      if (roleIds !== null && !permission?.canRead) {
        const permissions = await this.menus.getPermissions(userId)
        // Run managers can reuse inputs already frozen into a registered run, not arbitrary files.
        const runResources = permissions.includes('pi-workflow:run:manage')
          ? await this.resources.manager.query(`SELECT resource.id FROM platform.pi_resources resource
              JOIN platform.pi_runs run ON run.authorization_snapshot->'resources'
                @> jsonb_build_array(jsonb_build_object('id', resource.id::text))
              WHERE resource.object_key=$1 LIMIT 1`, [normalized.key])
          : []
        if (runResources.length)
          return { ...normalized, stat }
        // Course managers may read registered course media, never arbitrary netdisk objects.
        const course = permissions.includes('agent-app:teaching:list') && permissions.includes('agent-app:teaching:manage')
          && /^netdisk\/teaching\/\d+\/[0-9a-f-]+\.(?:mp4|webm|mov)$/.test(normalized.key)
          ? await this.resources.manager.query('SELECT id FROM teaching_tasks WHERE object_key=$1 AND created_by=$2 AND resource_id IS NOT NULL LIMIT 1', [normalized.key, Number(uploaderId)])
          : []
        if (!course.length)
          throw new NotFoundException('网盘文件不存在或无权访问')
      }
    }
    return { ...normalized, stat }
  }

  private async readBounded(key: string, expectedSize: number) {
    const stream = await this.minio.getObject(key)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk)
      size += bytes.length
      if (size > expectedSize || size > MAX_RESOURCE_SIZE)
        throw new ServiceUnavailableException('下载过程中输入文件大小发生变化')
      chunks.push(bytes)
    }
    if (size !== expectedSize)
      throw new ServiceUnavailableException('下载过程中输入文件大小发生变化')
    return Buffer.concat(chunks)
  }

  async register(key: string, userId: number, kind: 'netdisk' | 'repository-snapshot' = 'netdisk') {
    const scope = await this.scopes.resolve(userId)
    const object = await this.authorizedObject(key, userId)
    const content = await this.readBounded(object.key, object.stat.size)
    const resource = await this.resources.save(this.resources.create({
      userId,
      tenantId: scope.tenantId,
      kind,
      objectKey: object.key,
      hash: createHash('sha256').update(content).digest('hex'),
      size: content.length,
    }))
    return this.grant(resource)
  }

  async writeOutput(key: string, content: Buffer, userId: number) {
    await this.scopes.resolve(userId)
    const prefix = `pi-output/${userId}/`
    if (!key.startsWith(prefix) || !/^[\w./-]{1,1024}$/.test(key)
      || key.split('/').some(part => !part || part === '.' || part === '..') || content.length > MAX_RESOURCE_SIZE) {
      throw new ServiceUnavailableException('输出目标路径不合法')
    }
    if (await this.minio.exists(key))
      throw new ForbiddenException('任务的输出目标已存在，不允许覆盖')
    try {
      await this.minio.put(key, content, content.length, {
        userMetadata: { 'uploader-id': String(userId), 'pi-run-output': 'true' },
        contentType: 'application/octet-stream',
        ifNoneMatch: '*',
      })
    }
    catch {
      throw new ServiceUnavailableException('输出上传失败；系统不会覆盖已有目标文件')
    }
    const stat = await this.minio.tryStat(key)
    const metadata = stat?.metaData ?? {}
    const uploader = decodeMetaValue(metadata['x-amz-meta-uploader-id'] ?? metadata['uploader-id'])
    if (!stat || stat.size !== content.length || uploader !== String(userId))
      throw new ServiceUnavailableException('输出文件校验失败；请勿开启覆盖重试')
    return { objectKey: key }
  }

  private grant(resource: PiResourceEntity): PiResourceGrant {
    const extension = extname(resource.objectKey).slice(0, 16).replace(/[^.a-z0-9]/gi, '')
    return {
      id: resource.id,
      hash: resource.hash,
      size: resource.size,
      name: `${resource.id}${extension}`,
      kind: resource.kind,
      objectKey: resource.objectKey,
      ownerId: resource.userId,
    }
  }

  /**
   * 按归属者租户定位资源。
   *
   * 课程评测允许管理员以「执行人」身份启动上传者的任务，此时 run.userId 是管理员，
   * 而资源登记在上传者租户下。因此资源检索不能再以执行人的租户为准，
   * 必须由调用方显式声明归属者（ownerId），本服务据此校验：
   * 1. 归属者必须是有效的平台用户（防止伪造 ownerId 绕过租户边界）；
   * 2. 资源必须存在于归属者租户下；
   * 3. 对象级权限仍由 authorizedObject 按「实际操作人」校验，
   *    即非上传者本人还须是超管或对文件有显式可读授权。
   */
  private async resolveOwner(ids: string[], ownerId: number, operatorId: number): Promise<PiResourceEntity[]> {
    const ownerScope = await this.scopes.resolve(ownerId)
    const unique = [...new Set(ids)]
    if (!unique.length)
      return []
    const resources = await this.resources.find({
      where: { id: In(unique), tenantId: ownerScope.tenantId },
    })
    if (resources.length !== unique.length)
      throw new NotFoundException('输入文件在当前工作区不可用')
    for (const resource of resources)
      await this.authorizedObject(resource.objectKey, operatorId)
    // 快照按提交顺序冻结：批量任务提示词用 file-N 约定产物子目录，
    // In 查询返回顺序不保证，顺序错乱会把不同输入的产物张冠李戴。
    const byId = new Map(resources.map(resource => [resource.id, resource]))
    return unique.map(id => byId.get(id)!)
  }

  /**
   * 授权一批资源快照。
   *
   * @param ids 资源 ID 列表
   * @param operatorId 实际操作人（发起提交的用户），用于对象级权限校验
   * @param ownerId 资源归属者（上传者）；缺省为操作人本人
   */
  async authorize(ids: string[], operatorId: number, ownerId?: number): Promise<PiResourceGrant[]> {
    const owner = ownerId ?? operatorId
    const resources = await this.resolveOwner(ids, owner, operatorId)
    return resources.map(resource => this.grant(resource))
  }

  /**
   * 读取资源内容（运行期由 pi-runtime 通过内部接口调用）。
   *
   * 归属者取自提交时冻结的授权快照（grant.ownerId），保证运行期与提交期一致：
   * 管理员代启动的任务，读取仍按上传者租户定位资源，而对象级校验按运行用户进行。
   */
  async read(grant: PiResourceGrant, operatorId: number) {
    const owner = grant.ownerId ?? operatorId
    const ownerScope = await this.scopes.resolve(owner)
    const resource = await this.resources.findOne({ where: { id: grant.id, tenantId: ownerScope.tenantId } })
    if (!resource || resource.hash !== grant.hash || resource.size !== grant.size)
      throw new NotFoundException('输入文件快照不存在')
    const object = await this.authorizedObject(resource.objectKey, operatorId)
    const content = await this.readBounded(object.key, resource.size)
    const digest = createHash('sha256').update(content).digest('hex')
    if (digest !== resource.hash)
      throw new ServiceUnavailableException('输入文件完整性校验失败')

    let files: { name: string, content: string, sha256: string }[] | undefined
    if (resource.kind === 'repository-snapshot') {
      const snapshot = JSON.parse(content.toString('utf8'))
      if (!Array.isArray(snapshot.files) || snapshot.files.length < 1 || snapshot.files.length > 200)
        throw new ServiceUnavailableException('仓库快照必须包含 1–200 个文件')
      const names = new Set<string>()
      let expandedSize = 0
      files = snapshot.files.map((file: { path: string, content: string }) => {
        if (typeof file.path !== 'string' || file.path.length > 250 || !/^[\w./-]+$/.test(file.path)
          || file.path.split('/').some(part => !part || part === '.' || part === '..') || names.has(file.path)
          || typeof file.content !== 'string') {
          throw new ServiceUnavailableException('仓库快照文件不合法')
        }
        names.add(file.path)
        const bytes = Buffer.from(file.content, 'utf8')
        expandedSize += bytes.length
        if (expandedSize > MAX_RESOURCE_SIZE)
          throw new ServiceUnavailableException('仓库快照超过大小上限')
        return { name: `${resource.id}/${file.path}`, content: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') }
      })
    }
    return {
      name: grant.name,
      content: content.toString('base64'),
      sha256: digest,
      ...(files ? { files } : {}),
    }
  }
}
