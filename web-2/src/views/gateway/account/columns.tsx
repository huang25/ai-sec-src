import { Tag } from 'ant-design-vue';
import type { TableColumn } from '@/components/core/dynamic-table';

/** 账户/额度页面列定义（JSX 在 tsx 中书写，避免 vue-tsc 对 .vue 内 JSX 报错） */
export type AccountRow = API.GwAccount;
export type AccountTableColumn = TableColumn<AccountRow>;

export const INIT_STATUS: Record<string, { color: string; text: string }> = {
  pending: { color: 'blue', text: '初始化中' },
  initialized: { color: 'green', text: '已就绪' },
  failed: { color: 'red', text: '失败' },
};

export const accountColumns: AccountTableColumn[] = [
  { title: '#', dataIndex: 'id', width: 55, hideInSearch: true },
  {
    title: '平台用户',
    dataIndex: 'keyword',
    width: 160,
    formItemProps: { component: 'Input', componentProps: { placeholder: '用户名/昵称搜索' } },
    hideInTable: true,
  },
  {
    title: '平台用户',
    dataIndex: 'username',
    width: 140,
    hideInSearch: true,
    customRender: ({ record }) => record.username || record.displayName || `#${record.userId}`,
  },
  { title: '模型账户', dataIndex: 'newapiUsername', width: 120, hideInSearch: true },
  { title: 'new-api ID', dataIndex: 'newapiUserId', width: 100, hideInSearch: true },
  {
    title: '初始化状态',
    dataIndex: 'initStatus',
    width: 110,
    hideInSearch: true,
    customRender: ({ record }) => {
      const s = INIT_STATUS[record.initStatus] ?? { color: 'default', text: record.initStatus };
      return <Tag color={s.color}>{s.text}</Tag>;
    },
  },
  {
    title: 'new-api 状态',
    dataIndex: 'naStatus',
    width: 110,
    hideInSearch: true,
    customRender: ({ record }) =>
      record.naStatus === 1 ? <Tag color="green">启用</Tag> : <Tag color="red">禁用</Tag>,
  },
  {
    title: '失败原因',
    dataIndex: 'initError',
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => record.initError || '—',
  },
];
