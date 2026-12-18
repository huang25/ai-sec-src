import type { UpdatePiSkillDto } from './pi-skill.dto'
import type { PiSkillFile } from './pi-skill.entity'
import type { PiZipEntry } from './pi-zip'
import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { PiSkillEntity } from './pi-skill.entity'
import { readZipArchive } from './pi-zip'

export interface PiSkillSnapshot {
  code: string
  description: string
  content: string
  contentHash: string
  /** 文件内容以 base64 下发，运行时解码后写进沙箱 */
  files: { path: string, content: string }[]
  /** 该技能声明的出网域名；非空表示所在运行允许出网 */
  egressAllowlist: string[]
}

/**
 * 技能库。
 *
 * 存储分工：
 * - 对象存储 `skills/{租户}/{code}/…` 是文件的权威副本（SKILL.md、脚本、附件，允许二进制）；
 * - 数据库只存元数据与文件清单（路径、大小、对象键），不存正文；
 * - 不做版本：同名覆盖即生效，content_hash 记录变更，旧对象在覆盖时清掉。
 */
@Injectable()
export class PiSkillService {
  constructor(
    @InjectRepository(PiSkillEntity) private readonly skills: Repository<PiSkillEntity>,
    private readonly minio: MinioService,
    private readonly dataSource: DataSource,
  ) {}

  async list(tenantId: string) {
    // 平台能力目录全局共享：所有租户可见全部技能（写入仍归属发布者租户）。
    const items = await this.skills.find({ order: { id: 'DESC' } })
    return items.map(item => this.view(item))
  }

  async paginate(tenantId: string, page: number, pageSize: number, keyword?: string) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000
      || !Number.isSafeInteger(pageSize) || pageSize < 1) {
      throw new BadRequestException('分页参数不合法')
    }
    const size = Math.min(pageSize, 100)
    // 平台能力目录全局共享：所有租户可见全部技能（写入仍归属发布者租户）。
    const query = this.skills.createQueryBuilder('skill')
    const search = keyword?.trim() ?? ''
    if (search !== '')
      query.andWhere('(skill.code ILIKE :keyword OR skill.name ILIKE :keyword OR skill.description ILIKE :keyword)', { keyword: `%${search}%` })
    const [items, totalItems] = await query
      .orderBy('skill.id', 'DESC')
      .skip((page - 1) * size)
      .take(size)
      .getManyAndCount()
    return { items: items.map(item => this.view(item)), totalItems, page, pageSize: size }
  }

  async detail(id: number, tenantId: string) {
    // 平台能力目录全局共享：详情可跨租户查看。
    const entity = await this.require(id)
    return { ...this.view(entity), content: entity.content }
  }

  /**
   * 上传技能压缩包（zip）。这是技能的唯一新增方式。
   *
   * 约定：包内必须有一个 SKILL.md，它所在目录即技能根；根下其余文件按相对路径上传。
   * code 优先用请求显式指定，否则取 SKILL.md frontmatter 的 name，再退化为压缩包文件名。
   * 同名覆盖：先清空旧前缀下的对象，再写新文件，避免残留。
   */
  async importArchive(
    options: { buffer: Buffer, filename: string, code?: string },
    tenantId: string,
    userId: number,
  ) {
    const entries = readZipArchive(options.buffer)
    if (entries.length === 0)
      throw new BadRequestException('技能压缩包为空')

    const skillFile = this.pickSkillFile(entries)
    const root = skillFile.path.slice(0, skillFile.path.length - 'SKILL.md'.length)
    const content = skillFile.content.toString('utf8')

    const meta = parseFrontmatter(content)
    const code = options.code?.trim()
      || this.deriveCode(meta.name || options.filename.replace(/\.zip$/i, ''))
    if (!/^[a-z0-9][\w-]{0,79}$/i.test(code))
      throw new BadRequestException('无法从压缩包推导技能标识，请检查 SKILL.md 的 name 或上传文件名')

    const prefix = `skills/${this.scopeKey(tenantId)}/${code}`
    const collected = this.collectFiles(entries, root, skillFile.path, prefix)
    const payload = collected.map(item => item.meta)

    // 平台能力目录全局共享：code 全局唯一（跨租户重名直接命中旧记录覆盖语义）
    const existing = await this.skills.findOne({ where: { code } })
    if (existing?.objectPrefix !== undefined && existing.objectPrefix !== '') {
      const stale = await this.minio.listAll(`${existing.objectPrefix}/`)
      if (stale.length > 0)
        await this.minio.removeMany(stale.map(item => item.key))
    }

    await this.minio.put(`${prefix}/SKILL.md`, skillFile.content, skillFile.content.length)
    for (const item of collected)
      await this.minio.put(item.meta.objectKey, item.content, item.content.length)

    const name = (meta.name || code).slice(0, 120)
    const description = (meta.description || '').slice(0, 500)
    const contentHash = this.hashEntries(content, entries, root, skillFile.path)

    if (existing) {
      existing.name = name
      existing.description = description
      existing.content = content
      existing.files = payload
      existing.contentHash = contentHash
      existing.objectPrefix = prefix
      existing.status = 'active'
      existing.updatedBy = userId
      // 出网名单是人工配置，重新上传内容不应把它清空
      return { ...this.view(await this.skills.save(existing)), created: false }
    }

    const created = await this.skills.save(this.skills.create({
      tenantId,
      code,
      name,
      description,
      content,
      files: payload,
      contentHash,
      objectPrefix: prefix,
      egressAllowlist: [],
      status: 'active',
      createdBy: userId,
      updatedBy: userId,
    }))
    return { ...this.view(created), created: true }
  }

  async update(id: number, dto: UpdatePiSkillDto, tenantId: string, userId: number) {
    const entity = await this.require(id, tenantId)
    if (dto.name !== undefined)
      entity.name = dto.name
    if (dto.description !== undefined)
      entity.description = dto.description
    if (dto.status !== undefined)
      entity.status = dto.status
    if (dto.egressAllowlist !== undefined)
      entity.egressAllowlist = this.normalizeList(dto.egressAllowlist)
    entity.updatedBy = userId
    return this.view(await this.skills.save(entity))
  }

  private normalizeList(input?: string[]): string[] {
    if (!Array.isArray(input))
      return []
    return [...new Set(input.map(item => String(item).trim()).filter(item => item !== ''))]
  }

  /** 删除技能：先清对象存储，再删记录。被工作流引用时拒绝。 */
  async remove(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    const references = await this.workflowReferences(entity.code, tenantId)
    if (references.length > 0)
      throw new ConflictException(`技能已被工作流引用，无法删除：${references.join('、')}`)
    if (entity.objectPrefix) {
      await this.minio.removeMany([...new Set([
        `${entity.objectPrefix}/SKILL.md`,
        ...(entity.files ?? []).map(file => file.objectKey),
      ])])
    }
    await this.skills.remove(entity)
  }

  /** 发布校验与执行计划解析共用：按 code 取回启用中的技能，文件从对象存储读回。 */
  async resolve(tenantId: string, codes: readonly string[]): Promise<PiSkillSnapshot[]> {
    if (codes.length === 0)
      return []
    // 平台能力目录全局共享：技能按 code 唯一，不再按提交者租户过滤，
    // 使任意租户（上传者/管理员）提交的运行都能引用平台级已发布技能。
    const items = await this.skills.find()
    const byCode = new Map(items.map(item => [item.code, item]))
    const snapshots: PiSkillSnapshot[] = []
    for (const code of codes) {
      const item = byCode.get(code)
      if (!item)
        throw new ConflictException(`技能不存在：${code}`)
      if (item.status !== 'active')
        throw new ConflictException(`技能已停用：${code}`)
      const files: { path: string, content: string }[] = []
      for (const file of item.files ?? []) {
        const buffer = await this.minio.getBuffer(file.objectKey)
        files.push({ path: file.path, content: buffer.toString('base64') })
      }
      snapshots.push({
        code: item.code,
        description: item.description,
        content: item.content,
        contentHash: item.contentHash,
        files,
        egressAllowlist: item.egressAllowlist ?? [],
      })
    }
    return snapshots
  }

  /**
   * 定位技能根：SKILL.md 必须存在，可以放在压缩包根目录或一层目录下。
   * 同层级出现多个 SKILL.md 时直接拒绝——那说明一个包里塞了多个技能，
   * 静默取第一个会让其余文件被丢弃。
   */
  private pickSkillFile(entries: PiZipEntry[]): PiZipEntry {
    const candidates = entries
      .filter(entry => entry.path === 'SKILL.md' || entry.path.endsWith('/SKILL.md'))
    if (candidates.length === 0) {
      const wrongCase = entries.some(entry => /(?:^|\/)skill\.md$/i.test(entry.path))
      throw new BadRequestException(
        wrongCase
          ? '技能包内的入口文件必须是 SKILL.md（区分大小写），当前是 skill.md'
          : '技能包内缺少 SKILL.md：请放在压缩包根目录，或放在单个顶层目录下',
      )
    }

    const depth = Math.min(...candidates.map(entry => entry.path.split('/').length))
    const roots = candidates.filter(entry => entry.path.split('/').length === depth)
    if (roots.length > 1)
      throw new BadRequestException('技能包内存在多个 SKILL.md，一个压缩包只能包含一个技能')
    return roots[0]
  }

  private relativePath(entry: PiZipEntry, root: string, skillPath: string): string {
    if (entry.path === skillPath)
      return ''
    if (root !== '' && !entry.path.startsWith(root))
      return ''
    return root === '' ? entry.path : entry.path.slice(root.length)
  }

  /** 技能根下的文件清单（含对象键）与内容。路径已由 zip 解析器保证无穿越。 */
  private collectFiles(
    entries: PiZipEntry[],
    root: string,
    skillPath: string,
    prefix: string,
  ): { meta: PiSkillFile, content: Buffer }[] {
    const files: { meta: PiSkillFile, content: Buffer }[] = []
    for (const entry of entries) {
      const relative = this.relativePath(entry, root, skillPath)
      if (relative === '')
        continue
      files.push({
        meta: {
          path: relative,
          size: entry.content.length,
          objectKey: `${prefix}/${relative}`,
        },
        content: entry.content,
      })
    }
    return files
  }

  private hashEntries(content: string, entries: PiZipEntry[], root: string, skillPath: string): string {
    const hash = createHash('sha256').update(content)
    const files = entries
      .filter(entry => this.relativePath(entry, root, skillPath) !== '')
      .map(entry => ({ path: this.relativePath(entry, root, skillPath), content: entry.content }))
      .sort((first, second) => first.path.localeCompare(second.path))
    for (const file of files)
      hash.update(file.path).update(file.content)
    return hash.digest('hex')
  }

  private deriveCode(raw: string): string {
    return raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  }

  /** 租户标识含 `user:` 这类字符，转成 S3 友好的段 */
  private scopeKey(tenantId: string): string {
    return tenantId.replace(/[^\w-]/g, '_')
  }

  private async require(id: number, _tenantId?: string) {
    // 平台能力目录全局共享：详情/编辑目标可跨租户定位。
    const entity = await this.skills.findOne({ where: { id } })
    if (!entity)
      throw new NotFoundException('技能不存在')
    return entity
  }

  private async workflowReferences(code: string, tenantId: string): Promise<string[]> {
    // 删除保护按全局引用检查：任一租户的工作流引用了该技能都拒绝删除。
    const rows = await this.dataSource.query(
      `SELECT DISTINCT name FROM platform.pi_workflows WHERE definition -> 'skills' ? $1`,
      [code],
    )
    return (rows as { name: string }[]).map(row => row.name)
  }

  private view(entity: PiSkillEntity) {
    return {
      id: entity.id,
      code: entity.code,
      name: entity.name,
      description: entity.description,
      objectPrefix: entity.objectPrefix,
      files: (entity.files ?? []).map(file => ({ path: file.path, size: file.size })),
      egressAllowlist: entity.egressAllowlist ?? [],
      contentHash: entity.contentHash,
      status: entity.status,
      updatedAt: entity.updatedAt,
    }
  }
}

/**
 * 解析 SKILL.md 的 frontmatter，只取扁平的 `key: value`。
 * Agent Skills 规范要求 name / description 两个字段，其余键忽略。
 */
function parseFrontmatter(raw: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!match)
    return {}
  const result: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':')
    if (separator <= 0)
      continue
    const key = line.slice(0, separator).trim()
    let value = line.slice(separator + 1).trim()
    if (value.length >= 2
      && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\'')))) {
      value = value.slice(1, -1)
    }
    if (key !== '')
      result[key] = value
  }
  return result
}
