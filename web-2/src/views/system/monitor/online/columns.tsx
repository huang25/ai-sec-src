import { Tag } from 'ant-design-vue';
import type { TableColumn } from '@/components/core/dynamic-table';
import { formatToDateTime } from '@/utils/dateUtil';

export type TableListItem = API.OnlineUserInfo;

export const baseColumns: TableColumn<TableListItem>[] = [
  {
    title: '会话编号',
    dataIndex: 'tokenId',
    width: 360,
    ellipsis: true,
    hideInSearch: true,
  },
  {
    title: '用户名',
    dataIndex: 'username',
    width: 180,
    ellipsis: true,
    customRender: ({ record }) => (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', minWidth: 0 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={record.username}>{record.username}</span>
        {record.isCurrent && <Tag color="processing" style={{ flexShrink: 0, margin: 0 }}>我</Tag>}
      </div>
    ),
  },
  {
    title: '部门名称',
    dataIndex: 'deptName',
    width: 160,
    ellipsis: true,
  },
  {
    title: '登录IP',
    dataIndex: 'ip',
    width: 180,
    ellipsis: true,
  },
  {
    title: '登录地点',
    dataIndex: 'address',
    width: 180,
    ellipsis: true,
  },
  {
    title: '浏览器',
    dataIndex: 'browser',
    width: 220,
    ellipsis: true,
  },
  {
    title: '操作系统',
    dataIndex: 'os',
    width: 180,
    ellipsis: true,
  },
  {
    title: '登录时间',
    dataIndex: 'time',
    width: 200,
    ellipsis: true,
    customRender: ({ record }) => formatToDateTime(record.time),
  },
];
