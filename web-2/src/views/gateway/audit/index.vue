<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
import OperatorIdentity from '@/components/basic/operator-identity/index.vue';
import type { GwAuditCategory, GwAuditQueryParams, GwAuditRecord } from '@/api/backend/api/gateway'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { message } from 'ant-design-vue'
import Api from '@/api/'
import { Icon } from '@/components/basic/icon'
import FrontDateRange from '@/components/basic/front-date-range/index.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { resolveDateRange, type DatePreset } from '@/utils/date-range'
import { auditSnapshot, auditSummary, targetTypeLabel } from './presentation'

defineOptions({ name: 'GwAuditLog' })

const CATEGORY_OPTIONS: { value: GwAuditCategory, label: string }[] = [
  { value: 'channel', label: '渠道' },
  { value: 'model', label: '模型' },
  { value: 'key', label: '密钥' },
  { value: 'authorization', label: '员工授权' },
  { value: 'quota', label: '额度' },
  { value: 'account', label: '账户' },
]
const ACTION_OPTIONS = [
  { value: 'create', label: '创建' },
  { value: 'update', label: '修改' },
  { value: 'delete', label: '删除' },
  { value: 'enable', label: '启用' },
  { value: 'disable', label: '停用' },
  { value: 'rotate', label: '换发' },
  { value: 'revoke', label: '撤销' },
  { value: 'replace', label: '替换授权' },
  { value: 'adjust', label: '调整额度' },
  { value: 'quota', label: '密钥调额' },
  { value: 'init', label: '初始化' },
]

const days = ref<number | string>('all')
const start = ref('')
const end = ref('')
const range = computed(() => resolveDateRange({ days: days.value as DatePreset, start: start.value, end: end.value }))
const filters = ref({ category: '', action: '', operatorName: '', targetUserName: '', keyword: '' })
const rows = ref<GwAuditRecord[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const loading = ref(false)
const exporting = ref(false)
const loadError = ref('')
const tableScroll = ref<HTMLElement>()
const detailId = ref<number>()
const detailLoading = ref(false)
const detailError = ref('')
const detail = ref<GwAuditRecord>()
const detailContent = ref<HTMLDivElement>()
let listRequest = 0
let exportRequest = 0
let detailRequest = 0
let filterTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false

const validationError = computed(() => {
  if (range.value.error)
    return range.value.error
  return ''
})

const query = computed<GwAuditQueryParams>(() => ({
  ...(filters.value.category ? { category: filters.value.category as GwAuditCategory } : {}),
  ...(filters.value.action ? { action: filters.value.action } : {}),
  ...(filters.value.operatorName.trim() ? { operator_name: filters.value.operatorName.trim() } : {}),
  ...(filters.value.targetUserName.trim() ? { target_user_name: filters.value.targetUserName.trim() } : {}),
  ...(filters.value.keyword.trim() ? { keyword: filters.value.keyword.trim() } : {}),
  start_timestamp: range.value.start ? Math.floor(new Date(`${range.value.start}T00:00:00`).getTime() / 1000) : undefined,
  end_timestamp: range.value.end ? Math.floor(new Date(`${range.value.end}T23:59:59`).getTime() / 1000) : undefined,
}))

const load = async () => {
  clearTimeout(filterTimer)
  closeDetail()
  const request = ++listRequest
  loadError.value = ''
  if (validationError.value) {
    rows.value = []
    total.value = 0
    loading.value = false
    return
  }
  loading.value = true
  try {
    const result = await Api.gateway.gatewayAuditList({ ...query.value, page: page.value, pageSize: pageSize.value })
    if (request !== listRequest || disposed)
      return
    total.value = result.total ?? 0
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > lastPage) {
      page.value = lastPage
      return
    }
    rows.value = result.items ?? []
    if (tableScroll.value)
      tableScroll.value.scrollTop = 0
  }
  catch (error: any) {
    if (request === listRequest && !disposed) {
      rows.value = []
      total.value = 0
      loadError.value = error?.message || '审计日志加载失败，请重试'
    }
  }
  finally {
    if (request === listRequest && !disposed)
      loading.value = false
  }
}

watch([query, validationError], () => {
  ++listRequest
  ++exportRequest
  exporting.value = false
  loading.value = !validationError.value
  loadError.value = ''
  rows.value = []
  total.value = 0
  clearTimeout(filterTimer)
  if (page.value !== 1)
    page.value = 1
  else
    filterTimer = setTimeout(load, 300)
})
watch(page, load)

const changeSize = (size: number) => {
  pageSize.value = size
  if (page.value !== 1)
    page.value = 1
  else
    load()
}

const reset = () => {
  days.value = 'all'
  start.value = ''
  end.value = ''
  filters.value = { category: '', action: '', operatorName: '', targetUserName: '', keyword: '' }
}

const categoryLabel = (value: string) => CATEGORY_OPTIONS.find(item => item.value === value)?.label ?? value
const actionLabel = (value: string) => ACTION_OPTIONS.find(item => item.value === value)?.label ?? value
const formatTime = (value?: string) => value ? new Date(value).toLocaleString() : '未记录'

const closeDetail = () => {
  ++detailRequest
  detailId.value = undefined
  detailLoading.value = false
  detailError.value = ''
  detail.value = undefined
}

const loadDetail = async (row: GwAuditRecord) => {
  const request = ++detailRequest
  detailId.value = row.id
  detailLoading.value = true
  detailError.value = ''
  detail.value = row
  await nextTick()
  if (request !== detailRequest || disposed)
    return
  // 重试按钮会被加载内容替换，焦点留在弹窗内，保持 Escape 与键盘导航有效。
  detailContent.value?.focus({ preventScroll: true })
  try {
    const result = await Api.gateway.gatewayAuditDetail({ id: row.id })
    if (request === detailRequest && !disposed)
      detail.value = result
  }
  catch (error: any) {
    if (request === detailRequest && !disposed)
      detailError.value = error?.message || '审计详情加载失败，请重试'
  }
  finally {
    if (request === detailRequest && !disposed)
      detailLoading.value = false
  }
}

const detailFields = computed(() => {
  const record = detail.value
  if (!record)
    return []
  return [
    { label: '操作时间', value: formatTime(record.createdAt) },
    { label: '操作人', value: record.operatorName, operator: true },
    { label: '操作来源', value: record.source === 'system' ? '系统联动' : '用户操作' },
    { label: '模块', value: categoryLabel(record.category) },
    { label: '动作', value: actionLabel(record.action) },
    { label: '操作对象', value: `${['account', 'user', 'authorization'].includes(record.targetType) && record.targetUserName ? record.targetUserName : record.targetName}（${targetTypeLabel(record.targetType)}）`, span: 2 },
    { label: '员工', value: record.targetUserName || '—' },
    { label: '来源 IP', value: record.ip || '—' },
    { label: '请求标识', value: record.requestId || '—', span: 2 },
    { label: '变更摘要', value: auditSummary(record), span: 2 },
    { label: '操作原因', value: record.reason === 'sync-default-models' ? '同步默认密钥的模型授权' : record.reason || '—', span: 2 },
    { label: '浏览器信息', value: record.userAgent || '—', span: 2 },
  ]
})

const csvCell = (value: unknown) => {
  let text = String(value ?? '')
  if (/^[\s]*[=+\-@]/.test(text))
    text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

const exportLogs = async () => {
  const request = ++exportRequest
  exporting.value = true
  try {
    const result = await Api.gateway.gatewayAuditExport(query.value)
    if (request !== exportRequest || disposed)
      return
    const lines: unknown[][] = [[
      '操作时间', '操作人', '来源', '模块', '动作', '对象类型', '对象名称', '员工', '变更摘要', '原因', '变更前', '变更后', 'IP', '请求标识',
    ]]
    for (const item of result.items ?? []) {
      lines.push([
        formatTime(item.createdAt), item.operatorName, item.source === 'system' ? '系统' : '用户',
        categoryLabel(item.category), actionLabel(item.action), targetTypeLabel(item.targetType), item.targetName,
        item.targetUserName || (item.targetUserId ? '未关联平台用户' : ''), auditSummary(item), item.reason === 'sync-default-models' ? '同步默认密钥的模型授权' : item.reason,
        auditSnapshot(item.beforeData, item.category, item.channelNames), auditSnapshot(item.afterData, item.category, item.channelNames), item.ip, item.requestId,
      ])
    }
    const blob = new Blob(['\uFEFF', lines.map(line => line.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `网关审计日志-${range.value.start ? `${range.value.start}-${range.value.end}` : '全部日期'}.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.success(`已导出 ${result.items?.length ?? 0} 条筛选记录`)
  }
  catch (error: any) {
    if (request === exportRequest && !disposed)
      message.error(error?.message || '审计日志导出失败')
  }
  finally {
    if (request === exportRequest && !disposed)
      exporting.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => {
  disposed = true
  ++listRequest
  ++exportRequest
  ++detailRequest
  clearTimeout(filterTimer)
})
</script>

<template>
  <section class="ay-panel resource-panel gateway-audit-page">
    <div class="ay-panel-inner">
      <div class="log-time-row">
        <span>时间</span>
        <FrontDateRange v-model="days" v-model:start="start" v-model:end="end" label="审计日志" />
      </div>
      <p v-if="validationError" class="error log-error" role="alert">{{ validationError }}</p>
      <div class="audit-filter-grid">
        <label>模块
          <ConsoleSelect
            v-model="filters.category"
            aria-label="审计模块筛选"
            :options="[{ label: '全部模块', value: '' }, ...CATEGORY_OPTIONS.map(item => ({ label: item.label, value: item.value }))]"
          />
        </label>
        <label>动作
          <ConsoleSelect
            v-model="filters.action"
            aria-label="审计动作筛选"
            :options="[{ label: '全部动作', value: '' }, ...ACTION_OPTIONS.map(item => ({ label: item.label, value: item.value }))]"
          />
        </label>
        <label>操作人<ConsoleInput v-model="filters.operatorName" maxlength="100" placeholder="输入操作人名称" aria-label="操作人名称模糊搜索" /></label>
        <label>员工<ConsoleInput v-model="filters.targetUserName" maxlength="100" placeholder="输入员工名称" aria-label="被操作员工名称模糊搜索" /></label>
        <label class="audit-keyword">关键词<ConsoleInput v-model="filters.keyword" maxlength="120" placeholder="对象、变更内容或原因" aria-label="审计日志关键词" /></label>
      </div>
      <div class="table-toolbar audit-toolbar">
        <span class="model-access-hint">{{ loading || loadError || validationError ? '—' : `筛选结果 ${total} 条` }}</span>
        <div class="ay-actions">
          <button class="ay-btn" type="button" :disabled="loading" @click="reset"><Icon class="icon" icon="ant-design:clear-outlined" />重置</button>
          <button class="ay-btn" type="button" :disabled="loading" @click="load"><Icon class="icon" icon="ant-design:reload-outlined" />刷新</button>
          <button class="ay-btn" type="button" :disabled="loading || exporting || !!validationError || !!loadError || !total" @click="exportLogs"><Icon class="icon" icon="ant-design:download-outlined" />{{ exporting ? '导出中…' : '导出筛选结果' }}</button>
        </div>
      </div>
      <div v-if="loadError" class="callout log-error" role="alert">{{ loadError }} <button class="ay-link" type="button" @click="load">重试</button></div>
      <a-spin :spinning="loading">
        <div ref="tableScroll" class="table-scroll audit-table-scroll" tabindex="0" role="region" aria-label="审计日志表格，可横向滚动" :aria-busy="loading">
          <table v-table-actions class="ay-table gateway-audit-table">
            <colgroup>
              <col style="width: 200px" /><col style="width: 165px" /><col style="width: 125px" />
              <col style="width: 190px" /><col style="min-width: 280px" /><col style="width: 112px" />
            </colgroup>
            <thead><tr><th>操作人</th><th>操作时间</th><th>模块 / 动作</th><th>操作对象</th><th>变更摘要</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td><OperatorIdentity :name="row.operatorName" :user-id="row.operatorId" :system="row.source === 'system'" /><small v-if="row.ip">{{ row.ip }}</small></td>
                <td>{{ formatTime(row.createdAt) }}</td>
                <td><span class="badge">{{ categoryLabel(row.category) }}</span><small>{{ actionLabel(row.action) }}</small></td>
                <td class="audit-target">{{ ['account', 'user', 'authorization'].includes(row.targetType) && row.targetUserName ? row.targetUserName : row.targetName }}<small>{{ targetTypeLabel(row.targetType) }}</small><small v-if="row.targetUserName && !['account', 'user', 'authorization'].includes(row.targetType)">员工：{{ row.targetUserName }}</small></td>
                <td class="audit-summary">{{ auditSummary(row) }}</td>
                <td><button class="ay-link" type="button" aria-haspopup="dialog" @click="loadDetail(row)">查看详情</button></td>
              </tr>
              <tr v-if="!rows.length"><td colspan="6" class="empty">{{ validationError ? '请修正筛选条件' : loadError ? '审计日志加载失败' : loading ? '正在加载审计日志…' : '当前条件下没有审计记录' }}</td></tr>
            </tbody>
          </table>
        </div>
      </a-spin>
      <FrontPager :model-value="page" :size="pageSize" :total="total" label="审计日志" @update:model-value="page = $event" @update:size="changeSize" />
    </div>

    <ConsoleDialog
      :open="detailId !== undefined"
      title="审计日志详情"
      description="查看操作记录、变更前后内容与请求信息。"
      width="720px"
      :footer="null"
      destroy-on-close
      @cancel="closeDetail"
    >
      <a-spin :spinning="detailLoading">
        <div ref="detailContent" class="audit-detail-content" tabindex="-1">
          <p v-if="detailLoading" role="status">正在加载审计详情…</p>
          <p v-else-if="detailError" class="error" role="alert">
            {{ detailError }} <button class="ay-link" type="button" @click="detail && loadDetail(detail)">重试</button>
          </p>
          <template v-else-if="detail">
            <a-descriptions :column="{ xs: 1, sm: 2 }" bordered size="small">
              <a-descriptions-item v-for="field in detailFields" :key="field.label" :label="field.label" :span="field.span || 1">
                <OperatorIdentity v-if="field.operator" :name="detail.operatorName" :user-id="detail.operatorId" :system="detail.source === 'system'" />
                <template v-else>{{ field.value }}</template>
              </a-descriptions-item>
            </a-descriptions>
            <div class="audit-snapshot-grid">
              <section><h3>变更前</h3><pre>{{ auditSnapshot(detail.beforeData, detail.category, detail.channelNames) }}</pre></section>
              <section><h3>变更后</h3><pre>{{ auditSnapshot(detail.afterData, detail.category, detail.channelNames) }}</pre></section>
            </div>
          </template>
        </div>
      </a-spin>
    </ConsoleDialog>
  </section>
</template>

<style scoped>
.gateway-audit-page { min-width: 0; }
.log-time-row { flex-wrap: wrap; }
.audit-filter-grid { display: grid; grid-template-columns: repeat(6, minmax(110px, 1fr)); gap: 12px; margin: 14px 0; }
.audit-filter-grid label { display: grid; gap: 6px; min-width: 0; color: var(--ay-muted); font-size: 12px; }
.audit-filter-grid input, .audit-filter-grid select { width: 100%; min-width: 0; height: 36px; border: 1px solid var(--ay-border); border-radius: 6px; padding: 0 10px; color: var(--ay-text); background: white; }
.audit-filter-grid input:focus-visible, .audit-filter-grid select:focus-visible { outline: 2px solid var(--ay-action); outline-offset: 2px; }
.audit-keyword { grid-column: span 2; }
.audit-toolbar { flex-wrap: wrap; }
.log-error { margin: 12px 0; }
.gateway-audit-page .audit-table-scroll .gateway-audit-table { min-width: 1040px; }
.gateway-audit-page .audit-table-scroll .gateway-audit-table th:last-child, .gateway-audit-page .audit-table-scroll .gateway-audit-table td:last-child:not([colspan]) { position: sticky; right: 0; z-index: 2; background: white; }
.gateway-audit-page .audit-table-scroll .gateway-audit-table th:last-child { z-index: 4; background: #f7f9fd; }
.audit-target, .audit-summary { white-space: normal; overflow-wrap: anywhere; }
.audit-target small, .gateway-audit-page tbody td small { display: block; margin-top: 3px; color: var(--ay-muted); }
.audit-detail-content { min-height: 48px; overflow-wrap: anywhere; }
.audit-detail-content :deep(.ant-descriptions-item-content) { white-space: normal; overflow-wrap: anywhere; }
.audit-snapshot-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }
.audit-snapshot-grid section { min-width: 0; border: 1px solid var(--ay-border); border-radius: 6px; overflow: hidden; }
.audit-snapshot-grid h3 { margin: 0; padding: 9px 12px; border-bottom: 1px solid var(--ay-border); font-size: 13px; font-weight: 600; }
.audit-snapshot-grid pre { max-height: 280px; margin: 0; padding: 12px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.55 ui-monospace, SFMono-Regular, Consolas, monospace; background: #f7f9fd; }
@media (max-width: 980px) { .audit-filter-grid { grid-template-columns: repeat(3, minmax(130px, 1fr)); } }
@media (max-width: 640px) {
  .audit-filter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .audit-keyword { grid-column: 1 / -1; }
  .audit-snapshot-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
