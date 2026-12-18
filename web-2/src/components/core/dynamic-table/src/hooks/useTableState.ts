import type { Table, TableProps } from 'ant-design-vue'
import type { DynamicTableProps } from '../dynamic-table'
import type { SchemaForm } from '@/components/core/schema-form'
import { omit } from 'lodash-es'
import { computed, reactive, ref, unref, watch } from 'vue'
import { useI18n } from '@/hooks/useI18n'
import tableConfig from '../dynamic-table.config'
import { nextPaginationFromData } from './pagination-sync'
import { useScroll } from './useScroll'

export type Pagination = TableProps['pagination']

export type TableState = ReturnType<typeof useTableState>

interface SearchState {
  sortInfo: Recordable
  filterInfo: Record<string, string[]>
}

export const useTableState = (props: DynamicTableProps) => {
  const { t } = useI18n()
  /** 表格实例 */
  const tableRef = ref<InstanceType<typeof Table>>()
  /** 查询表单实例 */
  const searchFormRef = ref<InstanceType<typeof SchemaForm>>()
  /** 编辑表格的表单实例 */
  const editTableFormRef = ref<InstanceType<typeof SchemaForm>>()
  /** 表格数据 */
  const tableData = ref<any[]>([])
  /** 内部属性 */
  const innerPropsRef = ref<Partial<DynamicTableProps>>({ ...props })
  /** 分页配置参数 */
  const paginationRef = ref<NonNullable<Pagination>>(false)
  /** 表格加载 */
  const loadingRef = ref<boolean>(!!props.loading)
  /** 表格是否全屏 */
  const isFullscreen = ref(false)
  /** 动态表格 div 容器 */
  const containerElRef = ref<HTMLDivElement | null>(null)
  /** 编辑表单model */
  const editFormModel = ref<Recordable>({})
  /** 所有验证不通过的表单项 */
  const editFormErrorMsgs = ref(new Map())
  /** 当前所有正在被编辑的行key的格式为：`${recordKey}`  */
  const editableRowKeys = ref(new Set<Key>())
  /** 当前所有正在被编辑的单元格key的格式为：`${recordKey}.${dataIndex}`，仅`editableType`为`cell`时有效  */
  const editableCellKeys = ref(new Set<Key>())
  /** 表格排序或过滤时的搜索参数 */
  const searchState = reactive<SearchState>({
    sortInfo: {},
    filterInfo: {},
  })

  const { scroll } = useScroll({ props, containerElRef })

  if (!Object.is(props.pagination, false)) {
    paginationRef.value = {
      current: 1,
      pageSize: tableConfig.defaultPageSize,
      total: 0,
      pageSizeOptions: [...tableConfig.pageSizeOptions],
      showSizeChanger: true, /**
                              * 显示可改变每页数量
                              */
      showTotal: total => t('component.table.total', { total }), // 显示总数
      // onChange: (current, pageSize) => pageOption?.pageChange?.(current, pageSize),
      // onShowSizeChange: (current, pageSize) => pageOption?.pageChange?.(current, pageSize),
      ...props.pagination,
    }
  }
  const getBindValues = computed(() => {
    const props = unref(innerPropsRef)

    let propsData: Recordable = {
      ...props,
      scroll: { ...unref(scroll), ...props.scroll },
      pagination: unref(paginationRef),
      rowKey: props.rowKey ?? 'id',
      loading: props.loading ?? unref(loadingRef),
      tableLayout: props.tableLayout ?? 'fixed',
    }
    // paginationMode 是表格组件自己的分页契约，不往下透传给 a-table（否则会落到 DOM 上）
    propsData = omit(propsData, ['class', 'onChange', 'columns', 'paginationMode'])
    return propsData
  })

  watch(() => props.pagination, value => {
    Object.assign(innerPropsRef.value, { pagination: value })
  }, { deep: true })
  watch(() => innerPropsRef.value.pagination, value => {
    paginationRef.value = value === false ? false : {
      ...(paginationRef.value || { current: 1, pageSize: tableConfig.defaultPageSize }),
      ...value,
    }
  }, { deep: true })

  // 如果外界设置了dataSource，那就直接用外界提供的数据
  watch(
    () => props.dataSource,
    (val) => {
      if (val) {
        tableData.value = val
        if (paginationRef.value) {
          // 服务端分页（调用方给了 total）只替换数据、不回写分页：按本页条数回写会把 total 缩成本页条数、
          // 页码夹回第 1 页，出现「页码 1 + 第 2 页数据」，第一页再也取不回来。
          const next = nextPaginationFromData({
            mode: props.paginationMode,
            pagination: props.pagination,
            current: paginationRef.value.current,
            pageSize: paginationRef.value.pageSize,
            dataLength: val.length,
            defaultPageSize: tableConfig.defaultPageSize,
          })
          if (next) {
            paginationRef.value.total = next.total
            paginationRef.value.current = next.current
          }
        }
      }
    },
    {
      immediate: true,
      deep: true,
    },
  )

  watch(
    () => props.columns,
    (val) => {
      if (val) {
        Object.assign(innerPropsRef.value, { columns: val })
      }
    },
    {
      immediate: true,
      deep: true,
    },
  )

  // 同步外部对props的修改
  watch(() => props.formProps, (val) => {
    if (val) {
      searchFormRef.value?.setSchemaFormProps(val)
    }
  })

  return {
    tableRef,
    editTableFormRef,
    loadingRef,
    isFullscreen,
    containerElRef,
    tableData,
    searchFormRef,
    innerPropsRef,
    getBindValues,
    paginationRef,
    editFormModel,
    editFormErrorMsgs,
    editableCellKeys,
    editableRowKeys,
    searchState,
  }
}
