import type { CompiledDocTemplate, DocColumn, DocContractReview, DocFieldPolicy, DocSectionGuide } from './engine/doc-engine.types'
import { createHash } from 'node:crypto'
import { hashContract } from './engine/doc-engine'

/**
 * AI 审阅只允许修改“语义属性”，不允许改写入地址。
 *
 * 结构（key、kind、targets、colIndex、行列表）由确定性解析器决定；
 * 这里所有建议都必须在候选集合内，越界项记录为 rejected，不阻断编制。
 */
export interface DocTemplateReviewField {
  key: string
  label?: string
  hint?: string
  guide?: string
  policy?: DocFieldPolicy
  columns?: { key: string, label?: string, required?: boolean }[]
  tick?: boolean
}

export interface DocTemplateReviewSection {
  heading: string
  guide?: string
  policy?: DocFieldPolicy
}

export interface DocTemplateReviewInput {
  fields?: DocTemplateReviewField[]
  sections?: DocTemplateReviewSection[]
  notes?: string
}

export interface DocTemplateReviewResult {
  contract: CompiledDocTemplate
  accepted: number
  rejected: { key: string, reason: string }[]
}

const POLICIES = new Set<DocFieldPolicy>(['required', 'optional', 'manual'])
const MAX_LABEL = 100
const MAX_HINT = 1000
const MAX_GUIDE = 2000
const MAX_NOTES = 2000

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string')
    return null
  const text = value.trim()
  return text.length <= max ? text : null
}

/** Merge validated AI suggestions into the deterministic contract and re-hash it. */
export function mergeTemplateReview(
  contract: CompiledDocTemplate,
  input: DocTemplateReviewInput,
  model?: string,
): DocTemplateReviewResult {
  const next = clone(contract)
  const rejected: { key: string, reason: string }[] = []
  let accepted = 0

  const fields = new Map(next.fields.map(field => [field.key, field]))
  for (const suggestion of input.fields ?? []) {
    if (!suggestion || typeof suggestion.key !== 'string') {
      rejected.push({ key: '', reason: 'missing key' })
      continue
    }
    const field = fields.get(suggestion.key)
    if (!field) {
      rejected.push({ key: suggestion.key, reason: 'unknown field' })
      continue
    }
    const before = JSON.stringify(field)
    let invalid = false

    if (suggestion.policy !== undefined) {
      if (!POLICIES.has(suggestion.policy)) {
        rejected.push({ key: field.key, reason: 'invalid policy' })
        invalid = true
      }
      else if (field.policy === 'manual' && suggestion.policy !== 'manual') {
        rejected.push({ key: field.key, reason: 'manual field cannot become a generated field' })
        invalid = true
      }
      else {
        // 必填策略已下线：AI 只能把字段标记为「可留白」或「人工填写」。
        field.policy = suggestion.policy === 'manual' ? 'manual' : 'optional'
      }
    }
    if (!invalid && suggestion.label !== undefined) {
      const label = clean(suggestion.label, MAX_LABEL)
      if (!label) {
        rejected.push({ key: field.key, reason: 'invalid label' })
        invalid = true
      }
      else {
        field.label = label
      }
    }
    if (!invalid && suggestion.hint !== undefined) {
      const hint = clean(suggestion.hint, MAX_HINT)
      if (hint === null) {
        rejected.push({ key: field.key, reason: 'invalid hint' })
        invalid = true
      }
      else {
        field.hint = hint
      }
    }
    if (!invalid && suggestion.guide !== undefined) {
      const guide = clean(suggestion.guide, MAX_GUIDE)
      if (guide === null) {
        rejected.push({ key: field.key, reason: 'invalid guide' })
        invalid = true
      }
      else {
        field.guide = guide
      }
    }
    if (!invalid && suggestion.tick !== undefined) {
      if (field.kind !== 'tick' || typeof suggestion.tick !== 'boolean') {
        rejected.push({ key: field.key, reason: 'tick flag requires a tick field' })
        invalid = true
      }
      else {
        field.fixedValue = suggestion.tick
      }
    }
    if (!invalid && suggestion.columns !== undefined) {
      const columns = field.columns ?? field.targets.find(target => target.type === 'row_loop')?.columns
      if (!columns?.length) {
        rejected.push({ key: field.key, reason: 'no columns to review' })
        invalid = true
      }
      else {
        const allowed = new Set(columns.map(column => column.key))
        const seen = new Set<string>()
        for (const column of suggestion.columns) {
          if (!column || typeof column.key !== 'string' || !allowed.has(column.key) || seen.has(column.key)
            || (column.label !== undefined && clean(column.label, MAX_LABEL) === null)
            || (column.required !== undefined && typeof column.required !== 'boolean')) {
            invalid = true
            break
          }
          seen.add(column.key)
        }
        if (invalid || seen.size !== allowed.size) {
          rejected.push({ key: field.key, reason: 'columns must match the compiled column set exactly' })
          invalid = true
        }
        else {
          const reviewed: DocColumn[] = columns.map((column) => {
            const suggestionColumn = suggestion.columns!.find(item => item.key === column.key)!
            return { ...column, label: clean(suggestionColumn.label, MAX_LABEL) ?? column.label, required: suggestionColumn.required ?? column.required }
          })
          field.columns = reviewed
          const rowTarget = field.targets.find(target => target.type === 'row_loop')
          if (rowTarget)
            rowTarget.columns = reviewed
        }
      }
    }
    if (!invalid && before !== JSON.stringify(field))
      accepted += 1
  }

  // Sections only cover existing headings; guide/policy are display metadata.
  if (input.sections?.length) {
    const guides = new Map<string, DocSectionGuide>((next.sections ?? []).map(section => [section.heading, section]))
    for (const suggestion of input.sections) {
      if (!suggestion || typeof suggestion.heading !== 'string' || !next.headings.includes(suggestion.heading)) {
        rejected.push({ key: suggestion?.heading ?? '', reason: 'unknown heading' })
        continue
      }
      const guide = suggestion.guide === undefined ? '' : clean(suggestion.guide, MAX_GUIDE)
      if (guide === null) {
        rejected.push({ key: suggestion.heading, reason: 'invalid section guide' })
        continue
      }
      if (suggestion.policy !== undefined && !POLICIES.has(suggestion.policy)) {
        rejected.push({ key: suggestion.heading, reason: 'invalid section policy' })
        continue
      }
      const before = JSON.stringify(guides.get(suggestion.heading) ?? null)
      guides.set(suggestion.heading, {
        heading: suggestion.heading,
        guide: guide || guides.get(suggestion.heading)?.guide || '',
        policy: suggestion.policy ?? guides.get(suggestion.heading)?.policy ?? 'optional',
      })
      if (before !== JSON.stringify(guides.get(suggestion.heading)))
        accepted += 1
    }
    next.sections = [...guides.values()]
  }

  const review: DocContractReview = {
    source: 'ai',
    ...(model ? { model } : {}),
    suggestionsHash: sha256(JSON.stringify(input)),
    accepted,
    rejected,
    ...(typeof input.notes === 'string' && input.notes.trim() ? { notes: input.notes.trim().slice(0, MAX_NOTES) } : {}),
  }
  next.review = review
  next.contractHash = hashContract(next)
  return { contract: next, accepted, rejected }
}
