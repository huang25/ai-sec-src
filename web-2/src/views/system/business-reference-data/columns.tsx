import type { FunctionalComponent } from 'vue'
import type { ReferenceTableItem } from '@/api/backend/api/businessReferenceData'
import type { TableColumn } from '@/components/core/dynamic-table'
import { Tag, Tooltip } from 'ant-design-vue'
import { formatToDateTime } from '@/utils/dateUtil'

export type TableListItem = ReferenceTableItem
export type TableColumnItem = TableColumn<TableListItem>

const NameCell: FunctionalComponent<TableListItem> = props => (
  <div class="brd-name-cell">
    <Tooltip title={props.fileName ? `来源：${props.fileName}` : '尚未导入文件'}>
      <span class="brd-name">{props.name}</span>
    </Tooltip>
  </div>
)

export const baseColumns: TableColumnItem[] = [
  {
    title: '名称',
    dataIndex: 'name',
    width: 200,
    customRender: ({ record }) => <NameCell {...record} />,
  },
  {
    title: '标签',
    dataIndex: 'tags',
    width: 180,
    customRender: ({ record }) => (
      record.tags?.length
        ? (
            <span class="brd-tags">
              {record.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
            </span>
          )
        : <span class="brd-muted">—</span>
    ),
  },
  {
    title: '描述',
    dataIndex: 'description',
    width: 240,
    customRender: ({ record }) => record.description
      ? <span class="brd-ellipsis" title={record.description}>{record.description}</span>
      : <span class="brd-muted">未填写描述</span>,
  },
  {
    title: '有效列数',
    dataIndex: 'activeColumnCount',
    width: 100,
    customRender: ({ record }) => <span title={`有效 ${record.activeColumnCount} 列 / 共 ${record.columnCount} 列`}>{record.activeColumnCount}</span>,
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    width: 180,
    customRender: ({ record }) => formatToDateTime(record.createdAt),
  },
]
