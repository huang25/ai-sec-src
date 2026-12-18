import { formatToDateTime } from '@/utils/dateUtil';
import type { TableColumn } from '@/components/core/dynamic-table';

export type GrantRow = API.GwGrantItem;
export type GrantTableColumn = TableColumn<GrantRow>;

/** 授权状态展示元数据（status 由后端查询期推导：expired = active 且已过 expires_at） */
export const grantStatusMeta: Record<string, { text: string, color: string }> = {
  active: { text: '有效', color: 'green' },
  expired: { text: '已过期', color: 'orange' },
  revoked: { text: '已撤销', color: 'default' },
};

export const grantColumns: GrantTableColumn[] = [
  { title: '#', dataIndex: 'id', width: 60, hideInSearch: true },
  {
    title: '对象类型',
    dataIndex: 'subject_type',
    width: 90,
    formItemProps: {
      component: 'Select',
      componentProps: {
        placeholder: '全部',
        allowClear: true,
        options: [
          { label: '用户', value: 'USER' },
          { label: '角色', value: 'ROLE' },
        ],
      },
    },
    customRender: ({ record }) =>
      record.subjectType === 'USER' ? <a-tag color="blue">用户</a-tag> : <a-tag color="purple">角色</a-tag>,
  },
  {
    title: '对象 ID',
    dataIndex: 'subject_id',
    width: 100,
    hideInTable: true,
    formItemProps: {
      component: 'InputNumber',
      componentProps: { placeholder: '平台用户/角色 id', min: 1, style: { width: '100%' } },
    },
  },
  {
    title: '对象',
    dataIndex: 'subjectName',
    width: 150,
    hideInSearch: true,
    customRender: ({ record }) => `${record.subjectName ?? record.subjectId} (#${record.subjectId})`,
  },
  {
    title: '模型 ID',
    dataIndex: 'model_id',
    width: 100,
    hideInTable: true,
    formItemProps: {
      component: 'InputNumber',
      componentProps: { placeholder: '模型 id', min: 1, style: { width: '100%' } },
    },
  },
  {
    title: '模型',
    dataIndex: 'modelDisplayName',
    width: 200,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => `${record.modelDisplayName ?? record.modelId} (#${record.modelId})`,
  },
  {
    title: '状态',
    dataIndex: 'status',
    width: 90,
    hideInSearch: true,
    customRender: ({ record }) => {
      const meta = grantStatusMeta[record.status] ?? { text: record.status, color: 'default' };
      return <a-tag color={meta.color}>{meta.text}</a-tag>;
    },
  },
  {
    title: '状态范围',
    dataIndex: 'status_scope',
    width: 140,
    hideInTable: true,
    searchField: 'status_scope',
    formItemProps: {
      component: 'Select',
      defaultValue: 'active',
      componentProps: {
        options: [
          { label: '有效授权（默认）', value: 'active' },
          { label: '全部（含过期/撤销）', value: 'all' },
        ],
      },
      // 后端 query 用 snake_case；默认不传 active_only（后端只看有效），选"全部"传 false
      transform: (value: unknown) => {
        const v = Array.isArray(value) ? undefined : value;
        if (v === 'all')
          return { active_only: false };
        return {};
      },
    },
  },
  {
    title: '过期时间',
    dataIndex: 'expiresAt',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) => (record.expiresAt ? formatToDateTime(new Date(record.expiresAt)) : '长期有效'),
  },
  {
    title: '备注',
    dataIndex: 'note',
    width: 160,
    hideInSearch: true,
    ellipsis: true,
  },
  {
    title: '授权时间',
    dataIndex: 'createdAt',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) => (record.createdAt ? formatToDateTime(new Date(record.createdAt)) : '-'),
  },
];
