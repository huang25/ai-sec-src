import type { DataSourceEntity } from '@/api/backend/api/systemDataSource'
import type { TableColumn } from '@/components/core/dynamic-table'
import { message, Tag, Typography } from 'ant-design-vue'
import { h } from 'vue'
import { Icon } from '@/components/basic/icon'
import { copyToClipboard } from '@/utils/clipboard'
import { formatToDateTime } from '@/utils/dateUtil'

export type TableListItem = DataSourceEntity
export type TableColumnItem = TableColumn<TableListItem>

/** 由连接要素拼装 JDBC 展示地址（后端不回传 jdbcUrl 时的兜底） */
export function buildJdbcUrl(record: Partial<DataSourceEntity>) {
  if (!record.host) {
    return undefined
  }
  const scheme = record.dbType === 'postgres' ? 'postgresql' : 'mysql'
  return `jdbc:${scheme}://${record.host}:${record.port ?? (scheme === 'postgresql' ? 5432 : 3306)}/${record.dbName ?? ''}`
}

/**
 * 颜色规范：主色 + 三辅助色，与 src/styles/figma-ui.less 的
 * --ui-accent / --ui-success / --ui-warning / --ui-danger 一致。
 */
const SPEC_COLOR = {
  accent: '#4A53F8',
  success: '#2AC8A0',
  warning: '#FFAB00',
  danger: '#FF6048',
} as const

/** 类型 → 规范色：四类数据源各占一色；自定义色值让 antd Tag 渲染为实心色块 + 白字 */
const typeColorMap: Record<string, string> = {
  mysql: SPEC_COLOR.accent,
  postgres: SPEC_COLOR.success,
  oracle: SPEC_COLOR.warning,
  dm: SPEC_COLOR.danger,
}

/**
 * 列定义（字典驱动）
 * @param typeLabelMap 字典 datasource_type 的 value → label 映射
 * @param rwLabelMap 字典 datasource_rw_mode 的 value → label 映射
 */
export function buildColumns(
  typeLabelMap: Record<string, string>,
  rwLabelMap: Record<string, string>,
): TableColumnItem[] {
  return [
    {
      title: '编码',
      dataIndex: 'code',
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
      title: '类型',
      dataIndex: 'dbType',
      hideInSearch: true,
      width: 140,
      customRender: ({ record }) => {
        const label = typeLabelMap[record.dbType] || record.dbType
        return h(Tag, { color: typeColorMap[record.dbType] || 'default' }, () => label)
      },
    },
    {
      title: 'JDBC 地址',
      dataIndex: 'jdbcUrl',
      hideInSearch: true,
      width: 260,
      ellipsis: true,
      customRender: ({ record }) => {
        const url = record.jdbcUrl || buildJdbcUrl(record)
        if (!url) {
          return '—'
        }
        // 地址展示保持原有省略样式，仅复制按钮换成 API Key 管理接入配置弹窗
        // 「企业服务地址」同款 icon-button（灰色图标、hover 浅蓝底变蓝），复用全局类
        return h(
          'span',
          {
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              maxWidth: '100%',
              verticalAlign: 'middle',
            },
          },
          [
            h(Typography.Text, {
              ellipsis: true,
              content: url,
              style: { flex: '1 1 auto', minWidth: '0' },
            }),
            h(
              'button',
              {
                'class': 'icon-button',
                'type': 'button',
                'aria-label': '复制 JDBC 地址',
                'style': { flex: '0 0 auto', width: '28px', height: '28px' },
                'onClick': () => {
                  copyToClipboard(url)
                    .then(() => message.success('已复制到剪贴板'))
                    .catch(() => message.error('复制失败，请手动复制'))
                },
              },
              [h(Icon, { class: 'icon', icon: 'ant-design:copy-outlined', style: { width: '16px', height: '16px' } })],
            ),
          ],
        )
      },
    },
    {
      title: '用户',
      dataIndex: 'username',
      hideInSearch: true,
      width: 130,
      ellipsis: true,
    },
    {
      title: '读写',
      dataIndex: 'readWrite',
      hideInSearch: true,
      width: 90,
      customRender: ({ record }) => {
        const mode = record.readWrite || record.accessMode
        // 纯文字展示，颜色与「用户」列一致（默认文字色），不再使用标签
        return rwLabelMap[mode] || (mode === 'readonly' ? '只读' : '读写')
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      hideInSearch: true,
      width: 90,
      customRender: ({ record }) => {
        const active = record.status === 'active'
        return h(Tag, { color: active ? 'green' : 'default' }, () => (active ? '启用' : '停用'))
      },
    },
    {
      title: '连接测试',
      dataIndex: 'lastTestAt',
      hideInSearch: true,
      width: 150,
      customRender: ({ record }) => {
        if (!record.lastTestAt) {
          return '—'
        }
        const ok = record.lastTestOk ?? record.lastTestStatus === 'success'
        const text = `${ok ? '✓' : '✗'} ${formatToDateTime(record.lastTestAt)}`
        // 规范色：成功绿 / 失败红
        return h('span', { style: { color: ok ? SPEC_COLOR.success : SPEC_COLOR.danger } }, text)
      },
    },
  ]
}
