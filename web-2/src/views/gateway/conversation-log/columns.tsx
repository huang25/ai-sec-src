import type { TableColumn } from '@/components/core/dynamic-table';

export type ConversationLogRow = API.GwConversationLog;
export type LogTableColumn = TableColumn<ConversationLogRow>;

export const logColumns: LogTableColumn[] = [
  {
    title: '平台用户',
    dataIndex: 'platform_username',
    width: 100,
    formItemProps: {
      component: 'Input',
      componentProps: { placeholder: '输入用户名称', maxlength: 100, style: { width: '100%' } },
    },
    customRender: ({ record }) => record.platform_username || '未关联平台用户',
  },
  {
    title: '模型',
    dataIndex: 'model_name',
    width: 160,
    formItemProps: { component: 'Input', componentProps: { placeholder: '输入模型名' } },
  },
  {
    title: '时间范围',
    dataIndex: 'time_range',
    width: 200,
    hideInTable: true,
    searchField: 'time_range',
    formItemProps: {
      component: 'RangePicker',
      componentProps: {
        showTime: true,
        format: 'YYYY-MM-DD HH:mm:ss',
        valueFormat: 'YYYY-MM-DD HH:mm:ss',
        placeholder: ['开始时间', '结束时间'],
      },
      transform: (value: unknown) => {
        const res: Record<string, number> = {};
        const range = Array.isArray(value) ? value : [];
        const [start, end] = range as [string, string];
        if (start) res.start_timestamp = Math.floor(new Date(start.replace(/-/g, '/')).getTime() / 1000);
        if (end) res.end_timestamp = Math.floor(new Date(end.replace(/-/g, '/')).getTime() / 1000);
        return res;
      },
    },
  },
  {
    title: '密钥用途名称',
    dataIndex: 'token_name',
    width: 100,
    formItemProps: { component: 'Input', componentProps: { placeholder: '输入密钥用途名称' } },
  },
  {
    title: '会话 ID',
    dataIndex: 'conversation_id',
    width: 170,
    hideInSearch: true,
    ellipsis: true,
  },
  {
    title: '耗时',
    dataIndex: 'use_time',
    width: 90,
    hideInSearch: true,
    customRender: ({ record }) => `${record.use_time} ms`,
  },
  {
    title: '状态',
    dataIndex: 'status_code',
    width: 80,
    hideInSearch: true,
    customRender: ({ record }) => {
      if (record.status_code == null) return '未记录';
      const ok = record.status_code >= 200 && record.status_code < 300;
      return <a-tag color={ok ? 'green' : 'red'}>{record.status_code}</a-tag>;
    },
  },
  {
    title: '流式',
    dataIndex: 'is_stream',
    width: 70,
    hideInSearch: true,
    customRender: ({ record }) => (record.is_stream ? '是' : '否'),
  },
  {
    title: '结束原因',
    dataIndex: 'finish_reason',
    width: 100,
    hideInSearch: true,
  },
  {
    title: '时间',
    dataIndex: 'created_at',
    width: 170,
    hideInSearch: true,
    customRender: ({ record }) =>
      record.created_at ? new Date(record.created_at * 1000).toLocaleString() : '-',
  },
];
