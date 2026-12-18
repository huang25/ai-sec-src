<script setup lang="ts">
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import FrontPager from '@/components/basic/front-pager/index.vue';
import { onMounted, ref, watch } from 'vue'
import { Button, Table, message } from 'ant-design-vue'
import type { TableColumnsType } from 'ant-design-vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import { teachingAgentApi, type TeachingOperationLog } from '@/api/backend/api/teachingAgent'

const props = defineProps<{
  open: boolean
  admin: boolean
}>()
const emit = defineEmits(['close'])

const logs = ref<TeachingOperationLog[]>([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const selected = ref<TeachingOperationLog | null>(null)

const filters = ref({
  query: '',
  type: '',
  result: '',
  start: '',
  end: '',
})

const operationTypes = [
  '上传课程', '编辑信息', '删除课程', '启动测评', '批量测评',
  '重新测评', '失败重试', '导出报告', '新增规则', '编辑规则', '删除规则', '保存草稿', '发布规则',
]

const columns: TableColumnsType<TeachingOperationLog> = [
  { title: '操作时间', dataIndex: 'createdAt', key: 'createdAt', width: 180, customRender: ({ text }) => formatTime(text) },
  { title: '操作人', dataIndex: 'actorName', key: 'actorName', width: 100 },
  { title: '操作类型', dataIndex: 'type', key: 'type', width: 120 },
  { title: '课程/规则', dataIndex: 'name', key: 'name' },
  { title: '执行结果', dataIndex: 'result', key: 'result', width: 100, customRender: ({ text }) => text === 'success' ? '成功' : '失败' },
  { title: '操作', key: 'action', width: 100, fixed: 'right', customRender: ({ record }) => h(Button, { class: 'console-table-action', type: 'link', size: 'small', onClick: () => { selected.value = record } }, () => '查看详情') },
]

function formatTime(at: string): string {
  return new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

async function loadLogs() {
  loading.value = true
  try {
    const res = await teachingAgentApi.operationLogs({
      page: page.value,
      pageSize: pageSize.value,
      query: filters.value.query || undefined,
      type: filters.value.type || undefined,
      result: (filters.value.result || undefined) as 'success' | 'failed' | undefined,
      start: filters.value.start || undefined,
      end: filters.value.end || undefined,
    })
    logs.value = res.items
    total.value = res.total
  } catch (e: any) {
    message.error(e?.message || '加载操作日志失败')
  } finally {
    loading.value = false
  }
}

function resetFilters() {
  // 页码由筛选监听统一回退到第 1 页；这里直接改 page 会和监听叠加成两次请求
  filters.value = { query: '', type: '', result: '', start: '', end: '' }
}

function closeDetail() {
  selected.value = null
}

/**
 * 筛选条件变化：先把页码拉回第 1 页再加载。
 *
 * 这里不能用「filters 监听 + 数组监听」两支 watch，那样筛选一变会同时触发
 * page 变更和 loadLogs，发出两次请求且返回顺序不定，列表可能被旧结果覆盖。
 */
watch(filters, () => {
  if (page.value !== 1)
    page.value = 1 // 页码变化交给下面的 watch 触发加载
  else
    loadLogs()
}, { deep: true })
/** 页码/每页条数变化才单独加载 */
watch([page, pageSize], () => loadLogs())
watch(() => props.open, (val) => {
  if (val && props.admin) loadLogs()
})

onMounted(() => {
  if (props.open && props.admin) loadLogs()
})

import { h } from 'vue'
</script>

<template>
  <ConsoleDialog
    :open="open && admin"
    title="操作日志"
    :width="900"
    :footer="null"
    @cancel="emit('close')"
  >


    <div class="course-log-filters">
      <ConsoleSearch
        v-model="filters.query"
        placeholder="搜索课程、规则、操作人或ID"
        clearable
        style="width: 200px"
      />
      <ConsoleSelect
        v-model="filters.type"
        :options="operationTypes.map(value => ({ label: value, value }))"
        placeholder="全部类型"
        style="width: 120px"
        clearable
        empty-value=""
      />
      <ConsoleSelect
        v-model="filters.result"
        :options="[{ label: '成功', value: 'success' }, { label: '失败', value: 'failed' }]"
        placeholder="全部结果"
        style="width: 110px"
        clearable
        empty-value=""
      />
      <ConsoleDate
        class="date-range-control"
        aria-label="课程操作日志日期范围"
        :model-value="[filters.start, filters.end]"
        @update:model-value="([start, end]) => Object.assign(filters, { start, end })"
      />
      <Button type="link" size="small" @click="resetFilters">重置</Button>
    </div>

    <Table
      :columns="columns"
      :data-source="logs"
      :loading="loading"
      :pagination="false"
      row-key="id"
      size="small"
      :scroll="{ x: 800 }"
    />

    <FrontPager
      v-model="page"
      :total="total"
      :size="pageSize"
      :size-options="[]"
      label="课程操作日志"
    />

    <ConsoleDialog
      :open="!!selected"
      title="操作详情"
      :width="500"
      :footer="null"
      @cancel="closeDetail"
    >
      <template v-if="selected">
        <h3>{{ selected.type }} · {{ selected.name }}</h3>
        <p>{{ formatTime(selected.createdAt) }} · {{ selected.actorName }} · {{ selected.result === 'success' ? '成功' : '失败' }}</p>
        <p class="teach-muted">对象ID：{{ selected.targetId }}</p>
        <div v-if="selected.detail" class="course-log-detail-text">
          <strong>详情：</strong>
          <pre>{{ selected.detail }}</pre>
        </div>
        <div v-if="selected.targets?.length" class="course-log-targets">
          <strong>操作目标：</strong>
          <div v-for="t in selected.targets" :key="String(t.id)" class="course-log-target-item">
            {{ t.name }}（ID: {{ t.id }}）
          </div>
        </div>
      </template>
    </ConsoleDialog>
  </ConsoleDialog>
</template>

<style scoped>
.teach-muted {
  font-size: 13px;
  color: var(--ui-muted);
  margin-bottom: 12px;
}
.course-log-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.course-log-detail-text pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 12px/1.8 inherit;
  background: #f7f9fc;
  padding: 12px;
  border-radius: 6px;
  margin-top: 8px;
}
.course-log-targets {
  margin-top: 12px;
}
.course-log-target-item {
  padding: 4px 0;
  font-size: 13px;
  color: var(--ui-secondary);
}
</style>
