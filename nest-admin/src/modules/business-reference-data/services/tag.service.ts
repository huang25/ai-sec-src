import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, Repository } from 'typeorm'

import { MAX_TAG_LENGTH, MAX_TAGS } from '../business-reference-data.constant'
import { ReferenceTagEntity } from '../entities/reference-tag.entity'

/** 标签清洗：去空、去重、截断、限个数量（与前端口径一致） */
export function sanitizeTags(input: unknown): string[] {
  if (!Array.isArray(input))
    return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of input) {
    const tag = String(raw ?? '').trim().slice(0, MAX_TAG_LENGTH)
    if (!tag || seen.has(tag))
      continue
    seen.add(tag)
    tags.push(tag)
    if (tags.length >= MAX_TAGS)
      break
  }
  return tags
}

/** 标签字典：联想与使用次数维护 */
@Injectable()
export class ReferenceTagService {
  constructor(@InjectRepository(ReferenceTagEntity) private readonly tags: Repository<ReferenceTagEntity>) {}

  /** 联想：高频优先，其次最近使用，支持前缀/包含匹配 */
  async suggest(keyword?: string, limit = 20) {
    const qb = this.tags.createQueryBuilder('t').where('t.status = :status', { status: 'active' })
    if (keyword?.trim())
      qb.andWhere('t.tag ILIKE :kw', { kw: `%${keyword.trim()}%` })
    const rows = await qb
      .orderBy('t.usage_count', 'DESC')
      .addOrderBy('t.last_used_at', 'DESC', 'NULLS LAST')
      .limit(Math.min(50, Math.max(1, limit)))
      .getMany()
    return rows.map(row => ({ tag: row.tag, usageCount: row.usageCount, lastUsedAt: row.lastUsedAt }))
  }

  /** 保存基础数据表时累加使用次数（幂等：同一次保存每个标签只加一次） */
  async touch(tags: string[], manager: EntityManager) {
    for (const tag of tags) {
      await manager.query(
        `INSERT INTO business_reference_data_tag (tag, usage_count, last_used_at, status)
         VALUES ($1, 1, now(), 'active')
         ON CONFLICT (tag) DO UPDATE SET usage_count = business_reference_data_tag.usage_count + 1, last_used_at = now()`,
        [tag],
      )
    }
  }
}
