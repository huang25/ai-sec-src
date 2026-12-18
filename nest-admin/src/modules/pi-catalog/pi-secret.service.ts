import type { CreatePiSecretDto, UpdatePiSecretDto } from './pi-secret.dto'
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { PiSecretEntity } from './pi-secret.entity'

export interface PiSecretPayload {
  token?: string
  username?: string
  password?: string
  headers?: Record<string, string>
}

/**
 * 凭据仓储。明文只在 process 内存里存在：
 * - 列表/详情永不返回 value，只返回 fingerprint；
 * - 解密仅通过 resolve() 提供给代理执行器；
 * - 主密钥走 env（PI_SECRET_KEY），不复用 utils/crypto.util.ts 里硬编码的 key。
 */
@Injectable()
export class PiSecretService {
  constructor(
    @InjectRepository(PiSecretEntity) private readonly secrets: Repository<PiSecretEntity>,
    private readonly config: ConfigService,
  ) {}

  async list(tenantId: string) {
    const items = await this.secrets.find({ where: { tenantId }, order: { id: 'DESC' } })
    return items.map(item => this.view(item))
  }

  async create(dto: CreatePiSecretDto, tenantId: string, userId: number) {
    const exists = await this.secrets.findOne({ where: { tenantId, code: dto.code } })
    if (exists)
      throw new ConflictException('凭据标识已存在')
    const payload = this.parsePayload(dto.kind, dto.value)
    return this.view(await this.secrets.save(this.secrets.create({
      tenantId,
      code: dto.code,
      name: dto.name,
      kind: dto.kind,
      cipher: this.encrypt(payload),
      fingerprint: this.fingerprint(payload),
      status: 'active',
      createdBy: userId,
      updatedBy: userId,
    })))
  }

  async update(id: number, dto: UpdatePiSecretDto, tenantId: string, userId: number) {
    const entity = await this.require(id, tenantId)
    if (dto.name !== undefined)
      entity.name = dto.name
    if (dto.status !== undefined)
      entity.status = dto.status
    if (dto.value !== undefined && dto.value !== '') {
      const payload = this.parsePayload(dto.kind ?? entity.kind, dto.value)
      entity.cipher = this.encrypt(payload)
      entity.fingerprint = this.fingerprint(payload)
    }
    entity.updatedBy = userId
    return this.view(await this.secrets.save(entity))
  }

  async remove(id: number, tenantId: string) {
    const entity = await this.require(id, tenantId)
    await this.secrets.remove(entity)
  }

  /** 供代理执行器使用：按 id 取回明文 payload。调用方不得记录返回值。 */
  async resolve(id: number, tenantId: string): Promise<PiSecretPayload> {
    const entity = await this.secrets.findOne({ where: { id, tenantId, status: 'active' } })
    if (!entity)
      throw new NotFoundException('凭据不可用或已停用')
    return this.decrypt(entity.cipher)
  }

  async findIdByCode(code: string, tenantId: string): Promise<number | null> {
    const entity = await this.secrets.findOne({ where: { tenantId, code, status: 'active' } })
    return entity?.id ?? null
  }

  /** 外部可见视图：绝不含 value / cipher。 */
  private view(entity: PiSecretEntity) {
    return {
      id: entity.id,
      code: entity.code,
      name: entity.name,
      kind: entity.kind,
      fingerprint: entity.fingerprint,
      status: entity.status,
      updatedAt: entity.updatedAt,
    }
  }

  private async require(id: number, tenantId: string) {
    const entity = await this.secrets.findOne({ where: { id, tenantId } })
    if (!entity)
      throw new NotFoundException('凭据不存在')
    return entity
  }

  private parsePayload(kind: string, raw: string): PiSecretPayload {
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value)
      throw new BadRequestException('请填写凭据内容')
    if (value.length > 8192)
      throw new BadRequestException('凭据内容不能超过 8192 个字符')
    if (kind === 'header') {
      let parsed: unknown
      try {
        parsed = JSON.parse(value)
      }
      catch {
        throw new BadRequestException('Header 型凭据必须是「请求头名称 → 值」的 JSON 对象')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new BadRequestException('Header 型凭据必须是「请求头名称 → 值」的 JSON 对象')
      const headers: Record<string, string> = {}
      for (const [key, headerValue] of Object.entries(parsed as Record<string, unknown>)) {
        if (!/^[A-Z0-9-]{1,64}$/i.test(key) || typeof headerValue !== 'string')
          throw new BadRequestException('存在不合法的请求头条目：名称只能包含字母、数字或短横线，值必须是字符串')
        headers[key] = headerValue
      }
      if (Object.keys(headers).length === 0)
        throw new BadRequestException('Header 型凭据不能为空对象')
      return { headers }
    }
    if (kind === 'basic') {
      const separator = value.indexOf(':')
      if (separator <= 0)
        throw new BadRequestException('Basic 型凭据必须是「用户名:密码」格式')
      return { username: value.slice(0, separator), password: value.slice(separator + 1) }
    }
    return { token: value }
  }

  private fingerprint(payload: PiSecretPayload): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32)
  }

  private material(): Buffer {
    const raw = this.config.get<string>('PI_SECRET_KEY') ?? process.env.PI_SECRET_KEY ?? ''
    if (raw.length < 16)
      throw new ServiceUnavailableException('PI_SECRET_KEY 未配置，或长度少于 16 个字符')
    return scryptSync(raw, 'pi-catalog-secret-v1', 32)
  }

  private encrypt(payload: PiSecretPayload): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.material(), iv)
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  }

  private decrypt(cipherText: string): PiSecretPayload {
    const buffer = Buffer.from(cipherText, 'base64')
    if (buffer.length < 29)
      throw new ServiceUnavailableException('凭据密文已损坏')
    const decipher = createDecipheriv('aes-256-gcm', this.material(), buffer.subarray(0, 12))
    decipher.setAuthTag(buffer.subarray(12, 28))
    const plain = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8')
    return JSON.parse(plain) as PiSecretPayload
  }
}
