<script setup>
import { Button, Divider } from 'ant-design-vue'
import { computed, h, onUnmounted, ref, watch } from 'vue'
import { businessReferenceDataApi } from '@/api/backend/api/businessReferenceData'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import { useTable } from '@/components/core/dynamic-table'
import { baseColumns } from '../columns'
import { usePrototypeContext } from '../context.js'

const { businessReferenceData: p } = usePrototypeContext()

// 列表由后端分页：p.total 是全集条数，p.items 只是当前页，分页状态归页面所有
const [DynamicTable] = useTable({ paginationMode: 'server' })

const fileInput = ref()
const reimportInput = ref()
const keyword = ref(p.search)
const tagFilter = ref(p.tagFilter ? p.tagFilter.split(',') : [])
const tagOptions = ref([])

async function loadTagOptions() {
  try {
    const tags = await businessReferenceDataApi.tagSuggestions()
    tagOptions.value = tags.map(item => ({ label: item.tag, value: item.tag }))
  }
  catch {
    tagOptions.value = []
  }
}

loadTagOptions()

let searchTimer
watch([keyword, tagFilter], () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    p.search = keyword.value.trim()
    p.tagFilter = tagFilter.value.join(',')
  }, 300)
})
onUnmounted(() => clearTimeout(searchTimer))

const pagination = computed(() => ({
  current: p.page,
  pageSize: p.size,
  total: p.total,
  showSizeChanger: true,
  showQuickJumper: true,
  showTotal: total => `共 ${total} 个基础数据表`,
}))

function actionButton(label, onClick) {
  return h(Button, { type: 'link', size: 'small', onClick }, { default: () => label })
}

const columns = [
  ...baseColumns,
  {
    title: '操作',
    key: 'ACTION',
    dataIndex: 'ACTION',
    hideInSearch: true,
    fixed: 'right',
    width: 260,
    customRender: ({ record }) => {
      const actions = [actionButton('管理数据', () => p.openDetail(record.id))]
      if (p.canUpdate) {
        actions.push(actionButton('编辑信息', () => p.openEdit(record.id)))
      }
      if (p.canImport) {
        actions.push(actionButton('重新导入', () => startReimport(record.id)))
      }
      if (p.canExport) {
        actions.push(actionButton('导出数据', () => p.exportSource(record.id, 'maintenance')))
      }
      if (p.canDelete) {
        actions.push(actionButton('删除', () => p.askDelete(record.id)))
      }
      const children = actions.flatMap((button, index) => (
        index < actions.length - 1
          ? [button, h(Divider, { type: 'vertical', class: 'brd-action-divider' })]
          : [button]
      ))
      return h('div', { class: 'brd-actions' }, children)
    },
  },
]

function onTableChange(info) {
  const { current, pageSize } = info
  if (pageSize && pageSize !== p.size) {
    p.size = pageSize
    return
  }
  if (current && current !== p.page) {
    p.page = current
  }
}

async function pick(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  await p.importFiles(files)
}

async function pickReimport(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) {
    await p.selectReimportFile(file)
  }
}

function startReimport(id) {
  if (p.beginReimport(id)) {
    reimportInput.value?.click()
  }
}
</script>

<template>
  <DynamicTable
    row-key="id"
    :columns="columns"
    :data-source="p.items"
    :pagination="pagination"
    :loading="p.loading"
    :search="false"
    bordered
    size="small"
    @change="onTableChange"
  >
    <template #afterHeaderTitle>
      <div class="brd-filters">
        <ConsoleSearch
          v-model="keyword"
          class="brd-search"
          placeholder="搜索名称"
          aria-label="按名称筛选基础数据表"
        />
        <ConsoleSelect
          v-model="tagFilter"
          class="brd-tag-filter"
          dropdown-class-name="console-select-dropdown"
          :options="tagOptions"
          clearable
          searchable
          :empty-value="[]"
          placeholder="按标签筛选（可多选）"
          aria-label="按标签筛选基础数据表"
        />
        <!-- 创建时间区间（查询条件最后一项）：含首尾两天，按北京时间切日；与列表「创建时间」列同源 -->
        <ConsoleDate
          v-model="p.createdRange"
          class="date-range-control"
          type="dateRange"
          :placeholder="['创建起始日', '创建结束日']"
          aria-label="按创建时间筛选基础数据表"
        />
      </div>
    </template>
    <template #toolbar>
      <a-button :disabled="p.busy" @click="p.refresh()">
        刷新
      </a-button>
      <a-button
        type="primary"
        :disabled="!p.canImport || p.busy"
        @click="fileInput?.click()"
      >
        {{ p.busy ? '正在解析…' : '导入数据表' }}
      </a-button>
    </template>
  </DynamicTable>
  <input
    ref="fileInput"
    class="ds-file-input"
    type="file"
    accept=".xlsx,.xls,.csv"
    aria-label="选择 Excel 基础数据表文件"
    @change="pick"
  >
  <input
    ref="reimportInput"
    class="ds-file-input"
    type="file"
    accept=".xlsx,.xls,.csv"
    aria-label="选择重新导入的文件"
    @change="pickReimport"
  >
</template>
