import type { GwKeyItem } from '@/api/backend/api/gwKey'
import type { TableColumn } from '@/components/core/dynamic-table'
import { formatToDateTime } from '@/utils/dateUtil'
import { keyStatusMeta } from './status'
export { keyStatusMeta } from './status'

export type KeyRow = GwKeyItem
export type KeyTableColumn = TableColumn<KeyRow>

/** 「我的密钥」基础列（操作列在 index.vue 中按登录人状态组装） */
export const keyBaseColumns: KeyTableColumn[] = [
  { title: '#', dataIndex: 'id', width: 60, hideInSearch: true },
  {
    title: '名称',
    dataIndex: 'name',
    width: 170,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => (
      <span>
        {record.name}
        {record.isDefault && record.status !== 'revoked' && (
          <a-tag color="geekblue" style="margin-left: 6px; margin-inline-end: 0">
            默认
          </a-tag>
        )}
      </span>
    ),
  },
  {
    title: '密钥指纹',
    dataIndex: 'fingerprint',
    width: 140,
    hideInSearch: true,
    customRender: ({ record }) => (
      <span style="font-family: monospace">{record.fingerprint}</span>
    ),
  },
  {
    title: '状态',
    dataIndex: 'status',
    width: 100,
    hideInSearch: true,
    customRender: ({ record }) => {
      const meta = keyStatusMeta[record.status] ?? { text: record.status, color: 'default' }
      return (
        <a-tag color={meta.color}>
          {meta.text}
          {record.convergedDisabled && record.status === 'disabled' ? '（授权收敛）' : ''}
        </a-tag>
      )
    },
  },
  {
    title: '模型范围',
    dataIndex: 'modelScope',
    width: 240,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => record.modelScope || '-',
  },
  {
    title: '额度用量',
    dataIndex: 'unlimited',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) => {
      if (record.status === 'revoked') {
        return '—'
      }
      const used = record.usedQuota != null ? `${(record.usedQuota / 500000).toFixed(4)} 元` : '—'
      // 参考new-api令牌页：不限量也展示已用；限量展示剩余/上限
      if (record.unlimited) {
        return `不限量 · 已用 ${used}`
      }
      const remain = record.remainQuota != null ? `${(record.remainQuota / 500000).toFixed(4)}` : '—'
      return `剩 ${remain} / 上限 ${((record.quotaLimit ?? 0) / 500000).toFixed(4)} 元`
    },
  },
  {
    title: '过期时间',
    dataIndex: 'expiredAt',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) =>
      record.expiredAt ? formatToDateTime(new Date(record.expiredAt)) : '长期有效',
  },
  {
    title: 'IP 白名单',
    dataIndex: 'allowIps',
    width: 140,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => record.allowIps || '不限',
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) =>
      record.createdAt ? formatToDateTime(new Date(record.createdAt)) : '-',
  },
]

/** 管理审计列表追加列（放最前：归属用户；固定左侧，防横向滚动时被裁剪） */
export const keyAdminUserColumn: KeyTableColumn = {
  title: '归属用户',
  dataIndex: 'username',
  width: 130,
  fixed: 'left',
  hideInSearch: true,
  ellipsis: true,
  customRender: ({ record }) => record.username ?? `#${record.userId}`,
}
