const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 })

export function formatCallAmount(row: Pick<API.GwConversationLog, 'amount' | 'billing_status' | 'result' | 'status_code' | 'upstream_status_code'>): string {
  if (typeof row.amount === 'number' && Number.isFinite(row.amount)) {
    return money.format(row.amount)
  }
  const status = row.status_code ?? row.upstream_status_code
  if (row.result !== 'success' && status != null && status >= 400 && status < 500) {
    return '—'
  }
  return row.billing_status === 'unavailable' ? '暂不可用' : '未获取到'
}
