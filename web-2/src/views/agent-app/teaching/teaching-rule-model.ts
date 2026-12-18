const names = [
  '教学目标科学合理',
  '教学内容组织科学',
  '教学环节流畅紧凑',
  '教学方法策略适切',
  '信息技术融合有效',
  '教学设计明确恰当',
  '作业练习规范科学',
  '资源完整与摄制规范',
]
const groups = [
  '目标内容',
  '目标内容',
  '教学过程',
  '教学过程',
  '教学过程',
  '教学资源',
  '教学资源',
  '技术规范',
]

export interface RuleRow {
  name: string
  group: string
  weight: number
}

export interface RuleDraft {
  name: string
  mode: 'system' | 'text'
  content?: string
  dimensions?: Array<{
    name: string
    indicators: Array<{ name: string, score: number | string }>
  }>
}

export interface ValidatedRule {
  name: string
  mode: 'system' | 'text'
  dimensions?: Array<{
    name: string
    indicators: Array<{ name: string, score: number }>
  }>
  content?: string
  description: string
  custom: true
}

export function ruleRows(rule: { mode?: string, dimensions?: Array<{ name: string, indicators: Array<{ name: string, score: number }> }>, weights?: number[] }): RuleRow[] {
  if (rule.mode === 'text') return [{ name: '规则整体要求', group: '自定义规则', weight: 100 }]
  // 防御：历史/手工写入的规则可能存在「维度缺 indicators”的畸形数据，
  // 此处过滤掉畸形维度而非崩溃；规则全部畸形时回退到内置八指标展示，避免整个规则库白屏。
  const dimensions = Array.isArray(rule.dimensions)
    ? rule.dimensions.filter(group => group && Array.isArray(group.indicators))
    : []
  if (dimensions.length > 0) {
    return dimensions.flatMap(group =>
      group.indicators.map(item => ({
        name: item.name,
        group: group.name,
        weight: item.score,
      })),
    )
  }
  return names.map((name, i) => ({ name, group: groups[i], weight: rule.weights?.[i] || 0 }))
}

export function validateRule(draft: RuleDraft, existing: Array<{ name: string }> = []): ValidatedRule {
  const name = String(draft.name || '').trim()
  if (!name || name.length > 100) throw new Error('请输入规则名称，最多100字。')
  if (existing.some((rule) => rule.name.trim() === name))
    throw new Error('规则名称已存在，请更换名称。')
  if (draft.mode === 'text') {
    const content = String(draft.content || '').trim()
    if (!content) throw new Error('请填写规则内容。')
    return {
      name,
      mode: 'text',
      content,
      description: '管理员自定义的纯文本测评规则。',
      custom: true,
    }
  }
  if (!draft.dimensions?.length) throw new Error('请至少添加一个维度。')
  const dimensions = draft.dimensions.map((group, i) => {
    const groupName = String(group.name || '').trim()
    if (!groupName || groupName.length > 50)
      throw new Error(`请填写第${i + 1}个维度名称，最多50字。`)
    if (!group.indicators?.length) throw new Error(`「${groupName}」至少需要一个指标。`)
    const indicators = group.indicators.map((item) => {
      const itemName = String(item.name || '').trim(),
        score = Number(item.score)
      if (!itemName || itemName.length > 100)
        throw new Error(`请填写「${groupName}」的指标名称，最多100字。`)
      if (
        item.score === '' || item.score === null || item.score === undefined ||
        !Number.isFinite(score) ||
        score <= 0 ||
        score > 100 ||
        Math.abs(score * 100 - Math.round(score * 100)) > 1e-7
      )
        throw new Error('指标分值须大于0、最多两位小数，且不超过100分。')
      return { name: itemName, score }
    })
    if (new Set(indicators.map((item) => item.name)).size !== indicators.length)
      throw new Error(`「${groupName}」内的指标名称不能重复。`)
    return { name: groupName, indicators }
  })
  if (new Set(dimensions.map((group) => group.name)).size !== dimensions.length)
    throw new Error('维度名称不能重复。')
  const total = dimensions
    .flatMap((group) => group.indicators)
    .reduce((sum, item) => sum + Math.round(item.score * 100), 0)
  if (total !== 10000) throw new Error(`指标总分须为100分，当前为${total / 100}分。`)
  return { name, mode: 'system', dimensions, description: '管理员在线创建的课程测评规则。', custom: true }
}

/**
 * 保存草稿的轻量校验：仅校验名称必填与长度，其余字段（维度/指标/分值/内容）允许未完成。
 * 草稿保存后置为 draft 状态，不会出现在新建评测任务的选择器中。
 */
export function validateRuleDraft(draft: RuleDraft, existing: Array<{ name: string }> = []): ValidatedRule {
  const name = String(draft.name || '').trim()
  if (!name || name.length > 100) throw new Error('请输入规则名称，最多100字。')
  if (existing.some((rule) => rule.name.trim() === name))
    throw new Error('规则名称已存在，请更换名称。')
  if (draft.mode === 'text') {
    return {
      name,
      mode: 'text',
      content: String(draft.content || ''),
      description: '管理员自定义的纯文本测评规则。',
      custom: true,
    }
  }
  // 草稿保留现有输入（含未填完的维度/指标/分值），不做完整性校验
  const dimensions = (draft.dimensions || [])
    .map((group) => ({
      name: String(group.name || '').trim(),
      indicators: (group.indicators || []).map((item) => ({
        name: String(item.name || '').trim(),
        score: item.score === '' || item.score === null || item.score === undefined
          ? 0
          : Number(item.score),
      })),
    }))
    .filter((group) => group.name !== '' && group.indicators.length > 0)
  return { name, mode: 'system', dimensions, description: '管理员在线创建的课程测评规则。', custom: true }
}
