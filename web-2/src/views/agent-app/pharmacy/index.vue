<script setup lang="ts">
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import PiRecoveryActions from '@/components/business/pi-recovery/PiRecoveryActions.vue'
import type { PharmacyItem, PrescriptionDetail, PrescriptionRecord } from '@/api/backend/api/pharmacyAgent'
import type { PiEvent } from '@/api/backend/api/piWorkflow'
import { Alert, Button, Card, Collapse, CollapsePanel, Empty, Image, message, Space, Spin, Table, Tag, Timeline, TimelineItem, UploadDragger } from 'ant-design-vue'
import SemiPagination from '@kousum/semi-ui-vue/dist/pagination'
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { PHARMACY_MAX_BYTES, PHARMACY_PERMISSIONS, pharmacyAgentApi, pharmacyRunStream } from '@/api/backend/api/pharmacyAgent'
import { mergePiEvents, piWorkflowApi } from '@/api/backend/api/piWorkflow'
import { useUserStore } from '@/store/modules/user'
import { piEventRows } from '@/views/pi-workflows/usePiConsole'
import { createUuid } from '@/utils/uuid'

defineOptions({ name: 'AgentAppPharmacy' })

const user = useUserStore()
const canList = computed(() => user.perms.includes(PHARMACY_PERMISSIONS.list))
const canSubmit = computed(() => canList.value && user.perms.includes(PHARMACY_PERMISSIONS.submit))

const statusLabels: Record<string, string> = {
  queued: '排队中',
  running: '识别中',
  interrupted: '已中断',
  recovering: '恢复中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}
function statusColor(status: string) {
  return ({ succeeded: 'green', failed: 'red', running: 'blue', queued: 'blue' } as Record<string, string>)[status] || 'default'
}
function dateLabel(value?: string) {
  return value ? new Date(value).toLocaleString() : ''
}

const state = reactive({
  submitting: false,
  historyLoading: false,
  activeRecordId: 0,
  activeRunId: '',
  activeFileName: '',
  activeStatus: '',
  events: [] as PiEvent[],
  detail: null as PrescriptionDetail | null,
  page: 1,
  pageSize: 10,
  total: 0,
  items: [] as PrescriptionRecord[],
  detailOpen: false,
  detailLoading: false,
})

const eventRows = computed(() => piEventRows(state.events))
const resultItems = computed<PharmacyItem[]>(() => {
  const findings = state.detail?.result?.findings as string[] ?? []
  return findings.map((text, i) => {
    try {
      const parsed = JSON.parse(text)
      return { index: parsed.index ?? i + 1, name: parsed.name || '', spec: parsed.spec || '', quantity: parsed.quantity ?? 0, unit: parsed.unit || '', dosage: parsed.dosage || '', frequency: parsed.frequency || '', days: parsed.days ?? 0, notes: parsed.notes || '' }
    }
    catch { /* 非 JSON 则按纯文本展示 */ }
    return { index: i + 1, name: text, spec: '', quantity: 0, unit: '', dosage: '', frequency: '', days: 0, notes: '' }
  })
})
const rawText = computed(() => state.detail?.rawText || (state.detail?.result?.raw_text as string) || '')
/** 任务结果摘要（report_result.summary），与 OCR 原文分开呈现 */
const summaryText = computed(() => (state.detail?.result?.summary as string) || '')
const isActive = computed(() => ['queued', 'running', 'recovering'].includes(state.activeStatus))
const resumeRequests = new Map<number, string>()
async function resumePrescription() {
  const id = state.activeRecordId
  const requestId = resumeRequests.get(id) ?? createUuid()
  resumeRequests.set(id, requestId)
  await pharmacyAgentApi.resume(id, requestId)
  resumeRequests.delete(id)
  await openDetail({ id, runId: state.activeRunId } as PrescriptionRecord)
}
async function retryDelivery() {
  const id = state.activeRecordId, key = -id
  const requestId = resumeRequests.get(key) ?? createUuid()
  resumeRequests.set(key, requestId)
  await pharmacyAgentApi.retryDelivery(id, requestId)
  resumeRequests.delete(key)
  await openDetail({ id, runId: state.activeRunId } as PrescriptionRecord)
}

const itemColumns = [
  { title: '#', dataIndex: 'index', width: 48 },
  { title: '药品名称', dataIndex: 'name' },
  { title: '规格', dataIndex: 'spec' },
  { title: '数量', dataIndex: 'quantity', width: 70 },
  { title: '单位', dataIndex: 'unit', width: 70 },
  { title: '用法', dataIndex: 'dosage' },
  { title: '频次', dataIndex: 'frequency' },
  { title: '天数', dataIndex: 'days', width: 60 },
  { title: '备注', dataIndex: 'notes' },
]

const historyColumns = [
  { title: 'ID', dataIndex: 'id', width: 64 },
  { title: '文件名', dataIndex: 'fileName', ellipsis: true },
  { title: '状态', dataIndex: 'status', key: 'status', width: 100 },
  { title: '药品条数', dataIndex: 'itemCount', width: 100 },
  { title: '提交时间', dataIndex: 'createdAt', key: 'createdAt', width: 180 },
  { title: '操作', key: 'action', width: 110, fixed: 'right' as const },
]

/** 前端压缩：长边 1600px，jpeg 质量递降到 1.5 MiB 内（规避 2 MiB 资源硬限） */
async function compressImage(file: File): Promise<File> {
  if (file.type === 'application/pdf' || file.size <= 1.5 * 1024 * 1024) {
    return file
  }
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (blob && blob.size <= 1.5 * 1024 * 1024) {
      const name = `${file.name.replace(/\.[^.]+$/, '')}.jpg`
      return new File([blob], name, { type: 'image/jpeg' })
    }
    if (quality === 0.55 && blob) {
      const name = `${file.name.replace(/\.[^.]+$/, '')}.jpg`
      const fallback = new File([blob], name, { type: 'image/jpeg' })
      if (fallback.size <= PHARMACY_MAX_BYTES) {
        return fallback
      }
    }
  }
  throw new Error('图片压缩后仍超过 2 MiB 上限，请更换更清晰的截图或拆分上传')
}

let controller: AbortController | undefined

function observeRun(runId: string, recordId: number) {
  controller?.abort()
  controller = new AbortController()
  pharmacyRunStream.stream(runId, controller.signal, (event) => {
    state.events = mergePiEvents(state.events, [event])
    if (['completed', 'succeeded', 'failed', 'cancelled'].includes(event.type)) {
      controller?.abort()
      controller = undefined
      void refreshDetail(recordId)
      void loadHistory(false)
    }
  }).catch(() => {
    // 流中断（如服务重启）：以详情接口的终态兜底，不打断页面
    void refreshDetail(recordId)
  })
}

async function refreshDetail(recordId: number) {
  try {
    const detail = await pharmacyAgentApi.detail(recordId)
    state.detail = detail
    state.activeStatus = detail.status
  }
  catch (error) {
    message.error(error instanceof Error ? error.message : '详情加载失败')
  }
}

async function loadHistory(loading = true) {
  if (!canList.value) {
    return
  }
  state.historyLoading = loading
  try {
    const page = await pharmacyAgentApi.list(state.page, state.pageSize)
    state.items = page.items
    state.total = page.total
  }
  catch (error) {
    message.error(error instanceof Error ? error.message : '历史记录加载失败')
  }
  finally {
    state.historyLoading = false
  }
}

/** 上传入口：校验 → 压缩 → 提交 → 订阅过程流（返回 false 阻止组件默认上传） */
async function handleUpload(file: File) {
  if (!canSubmit.value || state.submitting) {
    return false
  }
  if (!/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) {
    message.error('仅支持 png / jpg / jpeg / webp / pdf 格式的药单图片')
    return false
  }
  state.submitting = true
  try {
    const prepared = await compressImage(file)
    const idempotencyKey = createUuid()
    const submitted = await pharmacyAgentApi.submit(prepared, prepared.name, idempotencyKey)
    state.activeRecordId = submitted.id
    state.activeRunId = submitted.runId
    state.activeStatus = 'running'
    state.activeFileName = prepared.name
    state.detail = null
    state.page = 1
    state.events = []
    observeRun(submitted.runId, submitted.id)
    void loadHistory(false)
  }
  catch (error) {
    message.error(error instanceof Error ? error.message : '提交失败，请稍后重试')
  }
  finally {
    state.submitting = false
  }
  return false
}

async function openDetail(raw: unknown) {
  const record = raw as PrescriptionRecord
  state.detailOpen = true
  state.detailLoading = true
  state.activeRecordId = record.id
  state.activeRunId = record.runId
  state.activeFileName = record.fileName
  state.activeStatus = record.status
  try {
    const detail = await pharmacyAgentApi.detail(record.id)
    state.detail = detail
    state.activeStatus = detail.status
    const history = await piWorkflowApi.events(record.runId).catch(() => [])
    state.events = mergePiEvents([], history)
    if (['queued', 'running', 'recovering'].includes(detail.status)) {
      observeRun(record.runId, record.id)
    }
  }
  catch (error) {
    message.error(error instanceof Error ? error.message : '详情加载失败')
  }
  finally {
    state.detailLoading = false
  }
}

function closeDetail() {
  state.detailOpen = false
  controller?.abort()
  controller = undefined
}

onMounted(() => {
  void loadHistory()
})

onBeforeUnmount(() => {
  controller?.abort()
  controller = undefined
})
</script>

<template>
  <div class="pharmacy-agent">
    <Alert v-if="!canList" type="warning" show-icon message="当前账号未获得「智能体应用 → 药房药单识别」权限，请联系管理员分配菜单与权限。" />
    <template v-else>
      <Card :bordered="false" class="upload-card">
        <div class="card-heading">
          <div>
            <h2>药房药单识别</h2>
            <p>上传药单照片，智能体自动 OCR 识别并抽取药品清单，返回结构化表格。</p>
          </div>
        </div>
        <UploadDragger
          :show-upload-list="false"
          :multiple="false"
          :disabled="!canSubmit || state.submitting"
          accept=".png,.jpg,.jpeg,.webp,.pdf"
          :before-upload="handleUpload"
        >
          <p class="upload-hint">
            <Spin v-if="state.submitting" />
            <template v-else>
              点击或拖拽药单图片到此处（png / jpg / webp / pdf，≤2 MiB，大图会自动压缩）
            </template>
          </p>
        </UploadDragger>
        <Alert
          v-if="state.activeRecordId && isActive"
          type="info"
          show-icon
          :message="`智能体执行中：OCR 解析 → 药品抽取 → 结果汇总（${state.activeFileName}）`"
          class="notice"
        />
        <template v-if="state.activeRecordId">
          <div class="active-summary">
            <Space wrap>
              <Tag :color="statusColor(state.activeStatus)">
                {{ statusLabels[state.activeStatus] || state.activeStatus }}
              </Tag>
              <span class="muted">{{ state.activeFileName }}</span>
              <span v-if="state.detail?.itemCount != null" class="muted">共 {{ state.detail.itemCount }} 条药品</span>
            </Space>
          </div>
          <div class="event-panel">
            <Timeline v-if="eventRows.length">
              <TimelineItem v-for="row in eventRows" :key="row.id" :color="row.tone">
                <span class="event-label">{{ row.label }}</span>
                <p v-if="row.detail" class="event-detail">
                  {{ row.detail }}
                </p>
              </TimelineItem>
            </Timeline>
            <Empty v-else description="等待运行事件…" />
          </div>
          <Alert
            v-if="state.detail?.status === 'failed'"
            type="error"
            show-icon
            :message="state.detail?.error || '识别失败，请检查图片清晰度后重试'"
            class="notice"
          />
        </template>
      </Card>

      <Card v-if="resultItems.length" :bordered="false">
        <div class="card-heading">
          <div>
            <h3>识别结果</h3>
          </div>
        </div>
        <Table
          :data-source="resultItems"
          :columns="itemColumns"
          :pagination="false"
          :scroll="{ x: 1400 }"
          row-key="index"
          size="small"
          bordered
        />
        <Collapse v-if="summaryText || rawText" class="raw-collapse">
          <CollapsePanel v-if="summaryText" key="summary" header="任务结果摘要">
            <pre class="raw-text">{{ summaryText }}</pre>
          </CollapsePanel>
          <CollapsePanel v-if="rawText" key="raw" header="OCR 原文">
            <pre class="raw-text">{{ rawText }}</pre>
          </CollapsePanel>
        </Collapse>
      </Card>

      <Card :bordered="false">
        <div class="card-heading">
          <div>
            <h3>识别历史</h3>
          </div>
          <Button :loading="state.historyLoading" @click="loadHistory()">
            刷新
          </Button>
        </div>
        <Table
          :data-source="state.items"
          :columns="historyColumns"
          :scroll="{ x: 720 }"
          :loading="state.historyLoading"
          :pagination="false"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'status'">
              <Tag :color="statusColor(record.status)">
                {{ statusLabels[record.status] || record.status }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'createdAt'">
              {{ dateLabel(record.createdAt) }}
            </template>
            <template v-else-if="column.key === 'action'">
              <Button class="console-table-action" type="link" size="small" @click="openDetail(record)">
                查看详情
              </Button>
            </template>
          </template>
        </Table>
        <SemiPagination
          :current-page="state.page"
          :total="state.total"
          :page-size="state.pageSize"
          class-name="console-pagination pager"
          @page-change="state.page = $event; loadHistory()"
        />
      </Card>

      <ConsoleDialog drawer
        v-model:open="state.detailOpen"
        :title="`识别详情 #${state.activeRecordId}`"
        width="720"
        destroy-on-close
        @close="closeDetail"
      >
        <Spin :spinning="state.detailLoading">
          <template v-if="state.detail">
            <Space wrap class="detail-meta">
              <Tag :color="statusColor(state.detail.status)">
                {{ statusLabels[state.detail.status] || state.detail.status }}
              </Tag>
              <span class="muted">{{ state.detail.fileName }}</span>
              <span class="muted">{{ dateLabel(state.detail.createdAt) }}</span>
              <PiRecoveryActions :status="state.detail.status" :available="!!state.detail.recovery?.canResume"
                :permitted="user.perms.includes(PHARMACY_PERMISSIONS.resume)" :reason="state.detail.recovery?.reason" :notice="state.detail.recovery?.notice" :resume="resumePrescription"
                :can-deliver="!!state.detail.recovery?.canDeliver" :delivery="retryDelivery" />
            </Space>
            <div class="detail-image">
              <Image :src="state.detail.imageUrl" :alt="state.detail.fileName" width="100%" />
            </div>
            <Alert
              v-if="state.detail.status === 'failed'"
              type="error"
              show-icon
              :message="state.detail.error || '识别失败'"
              class="notice"
            />
            <Table
              v-if="resultItems.length"
              :data-source="resultItems"
              :columns="itemColumns"
              :pagination="false"
              :scroll="{ x: 1400 }"
              row-key="index"
              size="small"
              bordered
              class="detail-table"
            />
            <Collapse v-if="summaryText || rawText" class="raw-collapse">
              <CollapsePanel v-if="summaryText" key="summary" header="任务结果摘要">
                <pre class="raw-text">{{ summaryText }}</pre>
              </CollapsePanel>
              <CollapsePanel v-if="rawText" key="raw" header="OCR 原文">
                <pre class="raw-text">{{ rawText }}</pre>
              </CollapsePanel>
            </Collapse>
            <div class="detail-events">
              <h4>执行过程</h4>
              <Timeline v-if="eventRows.length">
                <TimelineItem v-for="row in eventRows" :key="row.id" :color="row.tone">
                  <span class="event-label">{{ row.label }}</span>
                  <p v-if="row.detail" class="event-detail">
                    {{ row.detail }}
                  </p>
                </TimelineItem>
              </Timeline>
              <Empty v-else description="暂无过程记录" />
            </div>
          </template>
        </Spin>
      </ConsoleDialog>
    </template>
  </div>
</template>

<style scoped>
.pharmacy-agent {
  display: grid;
  gap: 16px;
}

.upload-card :deep(.ant-upload-drag) {
  padding: 28px 16px;
}

.card-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.card-heading h2,
.card-heading h3 {
  margin: 0;
}

.card-heading p {
  margin: 4px 0 0;
  color: var(--ui-muted);
}

.upload-hint {
  margin: 0;
  color: var(--ui-secondary);
}

.notice {
  margin-top: 12px;
}

.active-summary {
  margin-top: 16px;
}

.event-panel {
  min-height: 72px;
  margin-top: 12px;
  padding: 12px 4px;
}

.event-label {
  font-weight: 600;
}

.event-detail {
  margin: 4px 0 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--ui-secondary);
  font-size: 13px;
  max-height: 160px;
  overflow-y: auto;
}

.raw-collapse {
  margin-top: 16px;
}

.raw-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
}

.pager {
  margin-top: 16px;
  text-align: right;
}

.detail-meta {
  margin-bottom: 12px;
}

.detail-image {
  margin: 12px 0;
}

.detail-table {
  margin-top: 12px;
}

.detail-events {
  margin-top: 16px;
}

.detail-events h4 {
  margin-bottom: 8px;
}

.muted {
  color: var(--ui-muted);
}
</style>
