import { Tag } from 'ant-design-vue';
import type { TableColumn } from '@/components/core/dynamic-table';
import { formatToDateTime } from '@/utils/dateUtil';

export type TableListItem = API.RoleEntity;
export type TableColumnItem = TableColumn<TableListItem>;

export const baseColumns: TableColumnItem[] = [
  {
    title: '角色ID',
    dataIndex: 'id',
    width: 100,
    hideInSearch: true,
    customRender: ({ record }) => `#${record.id}`,
  },
  {
    title: '角色名称',
    width: 170,
    dataIndex: 'name',
    ellipsis: true,
  },
  {
    title: '角色值',
    width: 140,
    dataIndex: 'value',
    ellipsis: true,
  },
  {
    title: '状态',
    dataIndex: 'status',
    width: 80,
    formItemProps: {
      component: 'Select',
      componentProps: {
        options: [
          {
            label: '启用',
            value: 1,
          },
          {
            label: '禁用',
            value: 0,
          },
        ],
      },
    },
    customRender: ({ record }) => {
      const enable = ~~record.status === 1;
      return <Tag color={enable ? 'green' : 'red'}>{enable ? '启用' : '停用'}</Tag>;
    },
  },
  {
    title: '备注',
    dataIndex: 'remark',
    width: 150,
    ellipsis: true,
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    width: 170,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => {
      return formatToDateTime(record.createdAt);
    },
  },
  {
    title: '更新时间',
    dataIndex: 'updatedAt',
    width: 170,
    hideInSearch: true,
    ellipsis: true,
    customRender: ({ record }) => {
      return formatToDateTime(record.updatedAt);
    },
  },
];
