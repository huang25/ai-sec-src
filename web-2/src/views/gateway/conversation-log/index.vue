<script lang="ts" setup>
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
import OperatorIdentity from '@/components/basic/operator-identity/index.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { message } from 'ant-design-vue'
import Api from '@/api/'
import { Icon } from '@/components/basic/icon'
import FrontDateRange from '@/components/basic/front-date-range/index.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { useGatewayPermissions } from '@/hooks/useGatewayPermissions'
import { resolveDateRange, type DatePreset } from '@/utils/date-range'
import { extractTurnSummary } from './conversation-payload'
import TurnContent from './turn-content.vue'
import { formatCallAmount } from './billing'

defineOptions({ name: 'GwConversationLog' })
const { can } = useGatewayPermissions()
const route = useRoute()
const router = useRouter()
const days = ref<number | string>('all')
const start = ref('')
const end = ref('')
const range = computed(() => resolveDateRange({ days: days.value as DatePreset, start: start.value, end: end.value }))
const filters = reactive({ model: '', result: '', stream: '' })
const search = ref('')
const canManage = ref(false)
const modelNames = reactive(new Set<string>())
const modelOptions = computed(() => [
  { label: '全部模型', value: '' },
  ...[...new Set([...modelNames, filters.model].filter(Boolean))].sort().map(name => ({ label: name, value: name })),
])
const loading = ref(false)
const loadError = ref('')
const rows = ref<API.GwConversationLog[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const tableScroll = ref<HTMLElement>()
const exporting = ref(false)
let exportQuery: API.GwConversationLogListParams | undefined
let listRequest = 0
let exportRequest = 0
let filterTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false

const queryString = (name: string) => typeof route.query[name] === 'string' ? route.query[name] as string : ''
const canSearchUser = computed(() => canManage.value && queryString('scope') !== 'self')
const routeSearchField = computed(() => queryString('token_name') ? 'token_name' : undefined)
const routeSearch = computed(() => routeSearchField.value ? queryString(routeSearchField.value).trim() : '')
const editsRouteSearch = computed(() => search.value.trim() !== routeSearch.value)
const syncRoute = () => {
  search.value = routeSearch.value
  filters.model = queryString('model_name')
  filters.result = ['success', 'failure', 'unknown'].includes(queryString('result')) ? queryString('result') : ''
  if (queryString('start') || queryString('end')) {
    days.value = 'custom'
    start.value = queryString('start')
    end.value = queryString('end')
  }
  else {
    days.value = 'all'
    start.value = ''
    end.value = ''
  }
}
syncRoute()
const hasRouteFilters = computed(() => ['platform_user_id', 'model_name', 'token_name', 'start', 'end', 'result', 'scope'].some(name => !!queryString(name)))
const clearRouteFilters = async () => {
  const query = { ...route.query }
  for (const key of ['platform_user_id', 'model_name', 'token_name', 'start', 'end', 'result', 'scope']) delete query[key]
  await router.replace({ query })
}
watch(() => route.query, syncRoute, { deep: true })
watch(routeSearch, (value, previous) => {
  if (search.value.trim() === previous) search.value = value
})

// 手动搜索替换搜索框里显示的跳转条件，其他跳转条件仍然生效。
const userFilter = computed(() => queryString('platform_user_id'))
const keyFilter = computed(() => editsRouteSearch.value && routeSearchField.value === 'token_name' ? '' : queryString('token_name').trim())
const query = computed<API.GwConversationLogListParams>(() => ({
  ...(queryString('scope') === 'self' ? { scope: 'self' as const } : {}),
  ...(userFilter.value && /^\d+$/.test(userFilter.value) ? { platform_user_id: Number(userFilter.value) } : {}),
  ...(filters.model.trim() ? { model_name: filters.model.trim() } : {}),
  ...(keyFilter.value ? { token_name: keyFilter.value } : {}),
  ...(filters.result ? { result: filters.result as 'success' | 'failure' | 'unknown' } : {}),
  ...(filters.stream ? { is_stream: filters.stream === 'true' } : {}),
  start_timestamp: range.value.start ? Math.floor(new Date(`${range.value.start}T00:00:00+08:00`).getTime() / 1000) : undefined,
  end_timestamp: range.value.end ? Math.floor(new Date(`${range.value.end}T23:59:59+08:00`).getTime() / 1000) : undefined,
}))
const searchQueries = computed(() => {
  const term = search.value.trim()
  const base = query.value
  if (!editsRouteSearch.value || !term) return [base]

  const candidates: API.GwConversationLogListParams[] = []
  if (canSearchUser.value) candidates.push({ ...base, platform_username: term })
  candidates.push({ ...base, request_id: term })
  if (!base.token_name || base.token_name === term) candidates.push({ ...base, token_name: term })
  candidates.push({ ...base, conversation_id: term })
  return candidates
})
const validationError = computed(() => range.value.error || (userFilter.value && (!/^\d+$/.test(userFilter.value) || Number(userFilter.value) < 1) ? '跳转筛选条件无效，请清除跳转筛选后重试' : ''))
const ok = (status: number | null) => status != null && status >= 200 && status < 300
const resultLabel = (row: API.GwConversationLog) => row.result === 'success' ? '成功' : row.result === 'failure' ? '失败' : '结果未完整记录'
const formatTime = (ts?: number) => ts ? new Date(ts * 1000).toLocaleString() : '未记录'

const load = async () => {
  clearTimeout(filterTimer)
  const request = ++listRequest
  loadError.value = ''
  exportQuery = undefined
  if (validationError.value) { rows.value = []; total.value = 0; loading.value = false; return }
  loading.value = true
  try {
    const candidates = searchQueries.value
    for (const candidate of candidates) {
      const data = await Api.gateway.conversationLogList({ ...candidate, page: page.value, pageSize: pageSize.value })
      if (request !== listRequest || disposed) return
      canManage.value = !!data.can_manage
      if (!data.total && candidate !== candidates.at(-1)) continue

      total.value = data.total ?? 0
      const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value))
      if (page.value > lastPage) { page.value = lastPage; return }
      exportQuery = candidate
      rows.value = data.items ?? []
      for (const row of rows.value) if (row.model_name) modelNames.add(row.model_name)
      if (tableScroll.value) tableScroll.value.scrollTop = 0
      break
    }
  }
  catch (error: any) {
    if (request === listRequest && !disposed) {
      rows.value = []
      total.value = 0
      loadError.value = error?.message || '日志加载失败，请重试'
    }
  }
  finally { if (request === listRequest && !disposed) loading.value = false }
}
watch([searchQueries, validationError], () => {
  ++listRequest
  ++exportRequest
  exporting.value = false
  loading.value = !validationError.value
  loadError.value = ''
  if (validationError.value) { rows.value = []; total.value = 0 }
  clearTimeout(filterTimer)
  if (page.value !== 1) page.value = 1
  else filterTimer = setTimeout(load, 300)
})
watch(page, load)
const changeSize = (size: number) => {
  pageSize.value = size
  if (page.value !== 1) page.value = 1
  else load()
}
const reset = async () => {
  days.value = 'all'; start.value = ''; end.value = ''
  Object.assign(filters, { model: '', result: '', stream: '' })
  search.value = ''
  if (hasRouteFilters.value) await clearRouteFilters()
}

const loadModelOptions = async () => {
  const fetchModels = can('gw:model:view') ? Api.gateway.modelList : Api.gateway.modelMine
  try {
    for (let page = 1; !disposed; page++) {
      const result = await fetchModels({ page, pageSize: 100 }, { showErrorMsg: false })
      if (disposed) return
      const items = result.items ?? []
      for (const model of items) if (model.displayName) modelNames.add(model.displayName)
      if (!items.length || page * 100 >= (result.total ?? 0)) break
    }
  }
  catch {
    // 已加载的日志仍可提供模型选项。
  }
}

// Metadata only; prevent spreadsheet formula execution in user-controlled cells.
const csvCell = (value: unknown) => {
  let text = String(value ?? '')
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}
const exportLogs = async () => {
  if (!exportQuery) return
  const request = ++exportRequest
  exporting.value = true
  try {
    const data = await Api.gateway.conversationLogExport(exportQuery)
    if (request !== exportRequest || disposed) return
    const lines: unknown[][] = [['用户', '模型', '密钥用途名称', '请求标识', '会话 ID', '耗时 ms', 'HTTP 状态', '流式', '结束原因', '时间', '消费金额（元）', '输入 Token', '输出 Token', '调用结果', '尝试次数', '会话采集', '上游错误码']]
    for (const row of data.items ?? []) lines.push([row.platform_username || '未关联平台用户', row.model_name, row.token_name, row.request_id, row.conversation_id, row.use_time, row.status_code, row.is_stream ? '是' : '否', row.finish_reason, formatTime(row.created_at), formatCallAmount(row), row.prompt_tokens, row.completion_tokens, resultLabel(row), row.attempt_count, row.capture_status === 'missing' ? '未采集到会话详情' : '已采集', row.error_code])
    const url = URL.createObjectURL(new Blob(['\uFEFF', lines.map(line => line.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url; link.download = `调用日志-${range.value.start ? `${range.value.start}-${range.value.end}` : '全部日期'}.csv`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.success(`已导出 ${data.items?.length ?? 0} 条筛选记录`)
  }
  catch (error: any) { if (request === exportRequest && !disposed) message.error(error?.message || '导出失败，请重试') }
  finally { if (request === exportRequest && !disposed) exporting.value = false }
}

type TraceGroup = { conversation_id: string | null, inferred?: boolean, turns: API.GwConversationLog[] }
const visible = ref(false)
const modalMode = ref<'detail' | 'trace'>('detail')
const detailLoading = ref(false)
const detailError = ref('')
const anchor = ref<API.GwConversationLog>()
const groups = ref<TraceGroup[]>([])
const groupIndex = ref(0)
const selectedId = ref(0)
const activeGroup = computed(() => groups.value[groupIndex.value])
const activeTurn = computed(() => activeGroup.value?.turns.find(turn => turn.id === selectedId.value))
const previousBody = computed(() => {
  const turns = activeGroup.value?.turns ?? []
  const index = turns.findIndex(turn => turn.id === selectedId.value)
  return index > 0 ? turns[index - 1].request_body ?? undefined : undefined
})
const summary = (turn: API.GwConversationLog, index: number) => extractTurnSummary(turn.request_body, turn.response_body, index > 0 ? activeGroup.value?.turns[index - 1].request_body : undefined)
let detailRequest = 0
const openLog = async (row: API.GwConversationLog, mode: 'detail' | 'trace') => {
  const request = ++detailRequest
  anchor.value = row; modalMode.value = mode; visible.value = true
  groups.value = []; groupIndex.value = 0; selectedId.value = row.id
  detailLoading.value = true; detailError.value = ''
  try {
    if (mode === 'detail') {
      const detail = await Api.gateway.conversationLogDetail({ id: row.id })
      if (request !== detailRequest || disposed) return
      selectedId.value = detail.id
      groups.value = [{ conversation_id: detail.conversation_id, turns: [detail] }]
    }
    else {
      const result = await Api.gateway.conversationLogTrace({ id: row.id })
      if (request !== detailRequest || disposed) return
      groups.value = (result ?? []).map(group => ({ ...group, turns: group.turns ?? [] }))
      groupIndex.value = Math.max(0, groups.value.findIndex(group => group.turns.some(turn => turn.id === row.id)))
      if (!activeGroup.value?.turns.some(turn => turn.id === selectedId.value)) selectedId.value = activeGroup.value?.turns[0]?.id ?? 0
    }
  }
  catch (error: any) { if (request === detailRequest && !disposed) detailError.value = error?.message || '日志详情加载失败，请重试' }
  finally { if (request === detailRequest && !disposed) detailLoading.value = false }
}
const selectGroup = (index: number) => { groupIndex.value = index; selectedId.value = activeGroup.value?.turns[0]?.id ?? 0 }
const turnDetail = ref<HTMLElement>()
watch(selectedId, () => nextTick(() => { if (turnDetail.value) turnDetail.value.scrollTop = 0 }))
const modalElement = ref<HTMLElement>()
const closeButton = ref<HTMLButtonElement>()
let restoreFocus: HTMLElement | null = null
let previousOverflow = ''
const onKeydown = (event: KeyboardEvent) => {
  if (!visible.value) return
  if (event.key === 'Escape') visible.value = false
  if (event.key === 'Tab') {
    const focusable = Array.from(modalElement.value?.querySelectorAll<HTMLElement>('button:not(:disabled), select, summary, [tabindex="0"]') ?? [])
    const first = focusable[0]; const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
}
watch(visible, async (value, oldValue) => {
  if (value) {
    restoreFocus = document.activeElement as HTMLElement
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    await nextTick(); closeButton.value?.focus()
  }
  else if (oldValue) {
    ++detailRequest; groups.value = []; anchor.value = undefined
    document.body.style.overflow = previousOverflow
    restoreFocus?.focus()
  }
})
onMounted(() => { document.addEventListener('keydown', onKeydown); load(); loadModelOptions() })
onBeforeUnmount(() => {
  disposed = true; ++listRequest; ++detailRequest; ++exportRequest
  clearTimeout(filterTimer); document.removeEventListener('keydown', onKeydown)
  if (visible.value) document.body.style.overflow = previousOverflow
})
</script>

<template>
  <section class="ay-panel resource-panel gateway-call-logs">
    <div class="ay-panel-inner">
      <div class="log-filter-bar">
        <div class="log-primary-filters">
          <div class="log-filter">
            <span>搜索</span>
            <ConsoleSearch
              v-model="search"
              class="search-input"
              :placeholder="canSearchUser ? '输入用户名称 / 密钥用途名称 / 请求标识' : '输入密钥用途名称 / 请求标识'"
              :maxlength="100"
              aria-label="搜索调用日志"
              clearable
            />
          </div>
          <div class="log-filter log-date-field">
            <span>时间</span>
            <FrontDateRange v-model="days" v-model:start="start" v-model:end="end" label="日志" />
          </div>
        </div>
        <p v-if="validationError" class="error log-error" role="alert">{{ validationError }}</p>
        <div class="log-select-filters">
          <div class="log-filter">
            <span>模型</span>
            <ConsoleSelect v-model="filters.model" aria-label="日志模型筛选" :options="modelOptions" :dropdown-style="{ minWidth: '200px' }" searchable />
          </div>
          <div class="log-filter">
            <span>调用结果</span>
            <ConsoleSelect v-model="filters.result" aria-label="日志结果筛选" :options="[{ label: '全部结果', value: '' }, { label: '成功', value: 'success' }, { label: '失败', value: 'failure' }, { label: '结果未完整记录', value: 'unknown' }]" />
          </div>
          <div class="log-filter">
            <span>流式</span>
            <ConsoleSelect v-model="filters.stream" aria-label="日志流式筛选" :options="[{ label: '全部请求', value: '' }, { label: '流式', value: 'true' }, { label: '非流式', value: 'false' }]" />
          </div>
        </div>
      </div>
      <div class="table-toolbar log-actions">
        <div class="ay-actions"><button v-if="hasRouteFilters" class="ay-btn" type="button" @click="clearRouteFilters">清除跳转筛选</button><button class="ay-btn" type="button" @click="reset">重置</button><button class="ay-btn" type="button" :disabled="loading" @click="load">刷新</button><button class="ay-btn" type="button" :disabled="loading || exporting || !!validationError || !!loadError || !total" @click="exportLogs"><Icon class="icon" icon="ant-design:download-outlined" />{{ exporting ? '导出中…' : '导出筛选结果' }}</button></div>
      </div>
      <div v-if="loadError" class="callout log-error" role="alert">{{ loadError }} <button class="ay-link" type="button" @click="load">重试</button></div>
      <a-spin :spinning="loading">
        <div ref="tableScroll" class="table-scroll" tabindex="0" role="region" aria-label="调用日志表格，可横向滚动" :aria-busy="loading">
          <table v-table-actions class="ay-table gateway-session-log-table">
            <colgroup><col style="width: 210px" /><col style="width: 150px" /><col style="width: 130px" /><col style="width: 160px" /><col style="width: 90px" /><col style="width: 180px" /><col style="width: 72px" /><col style="width: 100px" /><col style="width: 160px" /><col style="width: 130px" /><col style="width: 140px" /></colgroup>
            <thead><tr><th class="log-time-cell">操作时间</th><th>模型</th><th>密钥用途名称</th><th>会话 ID</th><th>耗时</th><th>结果 / HTTP 状态</th><th>流式</th><th>结束原因</th><th>操作人</th><th>消费金额（元）</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td class="log-time-cell">{{ formatTime(row.created_at) }}</td>
                <td class="session-cell-clip" :title="row.model_name">{{ row.model_name || '未记录' }}</td>
                <td class="session-cell-clip" :title="row.token_name">{{ row.token_name || '未记录' }}</td>
                <td class="session-cell-clip mono" :title="row.conversation_id || '未记录会话 ID'">{{ row.conversation_id || '未记录' }}</td>
                <td>{{ Number.isFinite(row.use_time) ? `${row.use_time} ms` : '未记录' }}</td>
                <td class="call-result-cell">
                  <div class="call-result-summary">
                    <strong>{{ resultLabel(row) }}</strong>
                    <span v-if="row.status_code" class="status" :class="{ disabled: !ok(row.status_code) }"><i class="dot" />{{ row.status_code }}</span>
                    <span v-else class="muted">未记录</span>
                  </div>
                  <small v-if="row.attempt_count && row.attempt_count > 1">尝试 {{ row.attempt_count }} 次</small>
                </td>
                <td>{{ typeof row.is_stream === 'boolean' ? (row.is_stream ? '是' : '否') : '未记录' }}</td>
                <td>{{ row.finish_reason || '未记录' }}</td><td><OperatorIdentity :name="row.platform_username" :user-id="row.platform_user_id" /></td>
                <td class="billing-cell">{{ formatCallAmount(row) }}<small v-if="row.capture_status === 'missing'">未采集到会话详情</small></td>
                <td><div class="review-row-actions"><button class="ay-link" type="button" @click="openLog(row, 'detail')">详情</button><button v-if="canManage && row.capture_status !== 'missing'" class="ay-link" type="button" @click="openLog(row, 'trace')">查看轨迹</button></div></td>
              </tr>
              <tr v-if="!rows.length"><td colspan="11" class="empty">{{ validationError ? '请修正筛选条件' : loadError ? '加载失败，请重试' : loading ? '正在加载调用记录…' : '当前条件下没有调用记录，可调整筛选条件。' }}</td></tr>
            </tbody>
          </table>
        </div>
      </a-spin>
      <FrontPager :model-value="page" :size="pageSize" :total="total" label="调用日志" @update:model-value="page = $event" @update:size="changeSize" />
    </div>

    <Teleport to="body">
      <div v-if="visible" class="ay-scope">
        <div class="modal-backdrop ay-page console-v02">
          <section ref="modalElement" class="modal wide log-modal" :class="{ 'session-trace-modal': modalMode === 'trace' }" role="dialog" aria-modal="true" aria-labelledby="log-modal-title">
            <header class="modal-header"><div><h2 id="log-modal-title">{{ modalMode === 'trace' ? '会话轨迹' : '调用详情' }}</h2>
              <p class="console-dialog-description">查看请求、响应与会话轮次的详细记录。</p></div><button ref="closeButton" class="icon-button" type="button" aria-label="关闭日志详情" @click="visible = false"><Icon class="icon" icon="ant-design:close-outlined" /></button></header>
            <div class="modal-body">
              <div v-if="detailLoading" class="session-trace-empty" role="status">正在加载{{ modalMode === 'trace' ? '会话轨迹' : '调用详情' }}…</div>
              <div v-else-if="detailError" class="session-trace-empty" role="alert">{{ detailError }} <button class="ay-link" type="button" @click="anchor && openLog(anchor, modalMode)">重试</button></div>
              <div v-else-if="activeTurn" class="gateway-session-trace">
                <div v-if="modalMode === 'trace'" class="session-group-heading">
                  <strong>会话：{{ activeGroup?.conversation_id || '无会话 ID' }}</strong><span v-if="activeGroup?.inferred" class="badge orange">按上下文推断会话</span><span class="muted">{{ activeGroup?.turns.length }} 轮</span>
                  <ConsoleSelect v-if="groups.length > 1" :model-value="groupIndex" aria-label="选择会话组" :options="groups.map((group, index) => ({ label: `会话组 ${index + 1} · ${group.turns.length} 轮`, value: index }))" @update:model-value="selectGroup(Number($event))" />
                </div>
                <div class="session-trace-layout" :class="{ 'log-single-turn': modalMode === 'detail' }">
                  <nav v-if="modalMode === 'trace'" class="session-turn-nav" aria-label="会话轮次">
                    <button v-for="(turn, index) in activeGroup?.turns" :key="turn.id" class="session-turn-card" :class="{ active: selectedId === turn.id }" type="button" :aria-current="selectedId === turn.id ? 'step' : undefined" @click="selectedId = turn.id">
                      <span><strong>轮次 {{ index + 1 }}</strong><small>{{ turn.status_code || '未记录' }}</small></span><span class="session-turn-model">{{ turn.model_name }}</span>
                      <span v-if="summary(turn, index).callNames.length || summary(turn, index).resultCount" class="session-turn-tools"><i v-for="name in summary(turn, index).callNames" :key="name" class="badge">{{ name }}</i><i v-if="summary(turn, index).resultCount" class="badge">工具结果 ×{{ summary(turn, index).resultCount }}</i></span>
                      <span class="session-turn-time">{{ formatTime(turn.created_at) }}<br />{{ turn.use_time }} ms</span>
                    </button>
                  </nav>
                  <div ref="turnDetail" class="session-turn-detail"><TurnContent :key="activeTurn.id" :turn="activeTurn" :previous-body="modalMode === 'trace' ? previousBody : undefined" /></div>
                </div>
              </div>
              <div v-else class="session-trace-empty">暂无可展示的会话轮次</div>
            </div>
            <footer class="modal-footer"><button class="ay-btn" type="button" @click="visible = false">关闭</button></footer>
          </section>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.gateway-call-logs { min-width: 0; }
.gateway-call-logs .gateway-session-log-table { min-width: 1622px; }
.gateway-call-logs .gateway-session-log-table .log-time-cell { white-space: nowrap; overflow-wrap: normal; }
.call-result-summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.call-result-summary > strong, .call-result-summary > .status, .call-result-summary > .muted { white-space: nowrap; }
.gateway-call-logs .billing-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }
.log-filter-bar { display: grid; gap: 12px; margin: 20px 0 12px; container-type: inline-size; }
.log-primary-filters { display: grid; grid-template-columns: minmax(220px, 1fr) auto; gap: 12px; align-items: start; }
.log-filter { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 12px; color: var(--ui-muted); }
.log-primary-filters :deep(.search-input) { width: 100%; min-width: 0; }
.log-select-filters { min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.log-filter-bar :deep(.semi-select) { height: var(--ui-control-height); }
@container (max-width: 690px) {
  .log-primary-filters { grid-template-columns: minmax(0, 1fr) 240px; }
  .log-primary-filters .log-date-field :deep(.date-filter) { flex-wrap: wrap-reverse; }
  .log-date-field :deep(.date-range-control) { width: 100%; }
}
@container (max-width: 445px) {
  .log-primary-filters { grid-template-columns: minmax(0, 1fr); }
  .log-primary-filters .log-date-field :deep(.date-filter) { flex-wrap: wrap; }
  .log-date-field :deep(.date-range-control) { width: 260px; }
}
.log-actions { justify-content: flex-end; }
.log-actions .ay-actions { margin-block: 0; }
.log-error { margin: 12px 0; }
.ay-page.console-v02 .modal.log-modal { width: min(1120px, calc(100vw - 40px)); max-width: 1120px; }
.modal.log-modal .modal-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.modal.log-modal .log-single-turn .session-turn-detail { max-height: none; overflow: visible; }
.modal.log-modal.session-trace-modal { height: min(900px, calc(100dvh - 48px)); }
.modal.log-modal.session-trace-modal .modal-body { flex: 1; overflow: hidden; display: flex; flex-direction: column; }
.modal.log-modal .gateway-session-trace { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.modal.log-modal .session-trace-layout { flex: 1; min-height: 0; overflow: hidden; align-items: stretch; }
.modal.log-modal.session-trace-modal .session-turn-nav, .modal.log-modal.session-trace-modal .session-turn-detail { min-height: 0; max-height: none; overflow-y: auto; overscroll-behavior: contain; }
.modal.log-modal .session-turn-card { flex-shrink: 0; }
.modal.log-modal .log-single-turn { grid-template-columns: minmax(0, 1fr); }
@media (max-width: 760px) {
  .ay-page.console-v02 .modal.log-modal { width: calc(100vw - 28px); }
  .modal.log-modal.session-trace-modal { height: auto; }
  .modal.log-modal.session-trace-modal .modal-body { overflow-y: auto; display: block; }
  .modal.log-modal .session-trace-layout { display: flex; flex-direction: column; }
  .modal.log-modal.session-trace-modal .session-turn-nav { flex: 0 0 auto; max-height: none; overflow-x: auto; overflow-y: hidden; }
  .modal.log-modal.session-trace-modal .session-turn-detail { overflow: visible; }
}
@media (max-width: 520px) {
  .log-select-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
