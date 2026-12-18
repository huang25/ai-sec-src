import type { CapabilityEntity } from '@/api/backend/api/capability'
import type { TableColumn } from '@/components/core/dynamic-table'
import { Tag } from 'ant-design-vue'
import { h } from 'vue'
import { formatToDateTime } from '@/utils/dateUtil'

export type TableListItem = CapabilityEntity
export type TableColumnItem = TableColumn<TableListItem>

export const baseColumns: TableColumnItem[] = [
  {
    title: '编码',
    dataIndex: 'capabilityCode',
    hideInSearch: true,
    width: 180,
    ellipsis: true,
  },
  {
    title: '名称',
    dataIndex: 'name',
    hideInSearch: true,
    width: 160,
    ellipsis: true,
  },
  {
    title: '能力描述',
    dataIndex: 'description',
    hideInSearch: true,
    width: 260,
    ellipsis: true,
  },
  {
    title: '状态',
    dataIndex: 'status',
    hideInSearch: true,
    width: 100,
    customRender: ({ record }) => {
      const active = record.status === 'active'
      return h(Tag, { color: active ? 'green' : 'default' }, () => (active ? '启用' : '停用'))
    },
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    hideInSearch: true,
    width: 170,
    customRender: ({ record }) => (record.createdAt ? formatToDateTime(record.createdAt) : '—'),
  },
]
