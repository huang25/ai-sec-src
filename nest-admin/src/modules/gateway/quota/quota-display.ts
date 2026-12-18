/** new-api quota 是计费额度，不是 token 数量；本平台 500000 quota = 1 元。 */
export function formatQuotaYuan(value: unknown): string {
  if (value == null || value === '' || !Number.isFinite(Number(value)))
    return '未记录'
  return `${Number((Number(value) / 500000).toFixed(6))} 元`
}

export const quotaModeLabels = { add: '增加额度', subtract: '减少额度', override: '余额设为' } as const

/** 优先使用 new-api 的稳定操作标识；兼容没有 other.op 的历史英文流水。 */
export function quotaJournalContent(item: { content?: string, other?: unknown }): string {
  let other: any = item.other
  if (typeof other === 'string') {
    try {
      other = JSON.parse(other)
    }
    catch {
      other = null
    }
  }
  const op = other?.op
  const params = op?.params ?? {}
  if (op?.action === 'user.quota_add' && params.quota != null)
    return `增加额度 ${formatQuotaYuan(params.quota)}`
  if (op?.action === 'user.quota_subtract' && params.quota != null)
    return `减少额度 ${formatQuotaYuan(params.quota)}`
  if (op?.action === 'user.quota_override' && params.to != null)
    return `余额由 ${formatQuotaYuan(params.from)} 调整为 ${formatQuotaYuan(params.to)}`
  const content = item.content?.trim() ?? ''
  const change = /^(Increased|Decreased) user quota by (-?[\d.]+)$/i.exec(content)
  if (change)
    return `${change[1].toLowerCase() === 'increased' ? '增加额度' : '减少额度'} ${formatQuotaYuan(change[2])}`
  const override = /^Overrode user quota from (-?[\d.]+) to (-?[\d.]+)$/i.exec(content)
  if (override)
    return `余额由 ${formatQuotaYuan(override[1])} 调整为 ${formatQuotaYuan(override[2])}`
  if (content === 'Failed user quota adjustment')
    return '额度调整失败'
  return content && /[\u4E00-\u9FFF]/.test(content) ? content : '上游额度记录（暂无中文描述）'
}
