/** Shared by the prototype table and legacy column definitions. */
export const keyStatusMeta: Record<string, { text: string, color: string }> = {
  active: { text: '使用中', color: 'green' },
  disabled: { text: '已停用', color: 'orange' },
  expired: { text: '已过期', color: 'orange' },
  exhausted: { text: '额度耗尽', color: 'red' },
  revoked: { text: '已撤销', color: 'default' },
}
