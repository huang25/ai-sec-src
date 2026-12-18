<script lang="ts" setup>
import type { TableColumnItem, TableListItem } from './columns'
import type { DictItemOption } from '@/api/backend/api/dictItem'
import type { DataSourceType } from '@/api/backend/api/systemDataSource'
import type { LoadDataParams } from '@/components/core/dynamic-table'
import { message as $message } from 'ant-design-vue'
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import Api from '@/api/'
import { useTable } from '@/components/core/dynamic-table'
import { useFormModal } from '@/hooks/useModal/'
import { buildColumns, buildJdbcUrl } from './columns'
import { buildBaseSchemas, buildSearchSchemas, dictToLabelMap, dictToOptions } from './formSchemas'

defineOptions({
  name: 'SystemDataSource',
})

/** 类型下拉选项：从字典接口 datasource_type 异步获取（只取启用项、按 orderNo 排序） */
const loadTypeOptions = async () =>
  dictToOptions(await Api.dictItem.dictItemListByCode({ typeCode: 'datasource_type' }))

// 搜索区复用系统页统一的 SchemaForm（/system/* 页面统一 4 列网格样式），
// 「类型」下拉选项通过 componentProps.request 从字典接口 datasource_type 异步获取
// （SchemaForm 的 schemas 是挂载时快照，setProps 后补不生效，见 formSchemas.ts 说明）。
const [DynamicTable, dynamicTableInstance] = useTable({
  formProps: {
    // 清空关键字 / 选择类型后自动查询：等价于点「查询」按钮（校验 + 重置到第一页 + 按当前条件加载）。
    // 回调在事件触发时才读取 dynamicTableInstance，规避 useTable 参数求值期的暂时性死区。
    schemas: buildSearchSchemas(
      loadTypeOptions,
      () => dynamicTableInstance?.getSearchFormRef?.()?.submit?.(),
    ),
    autoSubmitOnEnter: true,
  },
})

const [showModal] = useFormModal()
const router = useRouter()

/** 字典选项（datasource_type / datasource_rw_mode） */
const typeDict = ref<DictItemOption[]>([])
const rwModeDict = ref<DictItemOption[]>([])

/** 表格列（类型/读写列用字典 value → label 映射渲染，不硬编码映射表） */
const dictColumns = shallowRef<TableColumnItem[]>(buildColumns({}, {}))

/** 拉取字典并注入列定义（搜索区类型下拉已改为 componentProps.request 自取字典） */
const loadDicts = async () => {
  const [typeList, rwModeList] = await Promise.all([
    Api.dictItem.dictItemListByCode({ typeCode: 'datasource_type' }),
    Api.dictItem.dictItemListByCode({ typeCode: 'datasource_rw_mode' }),
  ])
  typeDict.value = typeList || []
  rwModeDict.value = rwModeList || []
  dictColumns.value = buildColumns(dictToLabelMap(typeDict.value), dictToLabelMap(rwModeDict.value))
}

onMounted(() => {
  loadDicts().catch(() => {
    $message.warning('数据源字典加载失败，下拉选项可能不完整')
  })
})

/** 列表加载（合并搜索区条件） */
const loadData = async (params: LoadDataParams & { keyword?: string, type?: DataSourceType }) => {
  const res = await Api.systemDataSource.dataSourceList({
    page: params.page,
    pageSize: params.pageSize,
    keyword: params.keyword || undefined,
    type: params.type || undefined,
  })
  return res
}

/** 进入能力列表页（带上数据源类型，能力页用于 Oracle 动态参数规则的前端提示与校验） */
const goCapabilities = (record: TableListItem) => {
  router.push({
    path: `/system/data-source/${record.id}/capabilities`,
    query: { datasourceName: record.name, datasourceType: record.dbType },
  })
}

/**
 * 打开新建/编辑弹窗
 */
const openModal = async (record: Partial<TableListItem>) => {
  const [formRef] = await showModal({
    modalProps: {
      title: `${record.id ? '编辑' : '新建'}数据源`,
      width: 560,
      onFinish: async (values) => {
        if (record.id) {
          await Api.systemDataSource.dataSourceUpdate(record.id, values)
        }
        else {
          await Api.systemDataSource.dataSourceCreate(values as never)
        }
        dynamicTableInstance?.reload()
      },
    },
    formProps: {
      labelWidth: 100,
      schemas: buildBaseSchemas(dictToOptions(typeDict.value), dictToOptions(rwModeDict.value)),
    },
  })
  formRef?.setFieldsValue({
    ...record,
    // 后端不回传 jdbcUrl，编辑时由连接要素拼装回显（保存后后端会重新解析 host/port/dbName）
    jdbcUrl: record.jdbcUrl ?? buildJdbcUrl(record),
    // 表单字段 type/accessMode/enabled 由后端返回的 dbType/readWrite/status 派生
    type: record.dbType,
    // 读写模式固定为只读，不允许编辑修改
    accessMode: 'readonly',
    enabled: record.enabled ?? record.status !== 'disabled',
    // 编辑时密码留空，表示不修改
    password: undefined,
  })
}

/** 正在测试连接的行 id */
const testingId = ref<number>()

/** 连接测试 */
const handleTest = async (record: TableListItem) => {
  testingId.value = record.id
  try {
    const res = await Api.systemDataSource.dataSourceTest(record.id, { showErrorMsg: false })
    if (res?.ok) {
      $message.success(`连接成功（${res.elapsedMs ?? 0}ms）`)
      dynamicTableInstance?.reload()
    }
    else {
      $message.error(res?.message || '连接失败')
    }
  }
  catch (e: any) {
    $message.error(e?.message || '连接失败')
  }
  finally {
    testingId.value = undefined
  }
}

/** 删除 */
const delRowConfirm = async (record: TableListItem) => {
  await Api.systemDataSource.dataSourceDelete(record.id)
  dynamicTableInstance?.reload()
}

const columns = computed<TableColumnItem[]>(() => [
  ...dictColumns.value,
  {
    title: '操作',
    width: 260,
    dataIndex: 'ACTION',
    fixed: 'right',
    actionRowSize: 4,
    actions: ({ record }) => [
      {
        label: '能力列表',
        auth: 'system:data-source:read',
        onClick: () => goCapabilities(record),
      },
      {
        label: '测试',
        auth: 'system:data-source:test',
        loading: testingId.value === record.id,
        onClick: () => handleTest(record),
      },
      {
        label: '编辑',
        auth: 'system:data-source:update',
        onClick: () => openModal(record),
      },
      {
        label: '删除',
        auth: 'system:data-source:delete',
        danger: true,
        popConfirm: {
          title: '确定要删除该数据源吗？',
          okText: '删除',
          cancelText: '取消',
          onConfirm: () => delRowConfirm(record),
        },
      },
    ],
  },
])
</script>

<template>
  <div class="data-source-page">
    <DynamicTable
      row-key="id"
      header-title="数据源管理"
      :data-request="loadData"
      :columns="columns"
      :scroll="{ x: 1180 }"
      bordered
      size="small"
    >
      <template #toolbar>
        <a-button type="primary" :disabled="!$auth('system:data-source:create')" @click="openModal({})">
          <span aria-hidden="true" class="console-create-plus">+</span>新建
        </a-button>
      </template>
    </DynamicTable>
  </div>
</template>

<style lang="less" scoped>
  .data-source-page {
  // 页面容器样式由 DynamicTable 及全局控制台样式提供
}
</style>
