<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { message, Modal } from 'ant-design-vue'
import { teachingAgentApi, type TeachingTaskDetail as TeachingTaskDetailData } from '@/api/backend/api/teachingAgent'
import { useUserStore } from '@/store/modules/user'
import TeachingTaskDetailView from '../teaching/TeachingTaskDetail.vue'
import TeachingTaskInformationDialog from '../teaching/TeachingTaskInformationDialog.vue'
import { teachingCourseBreadcrumbKey } from '@/layout/shell/breadcrumb-context'
import { hasGeneratedReport } from '../teaching/teaching-utils'
import { createUuid } from '@/utils/uuid'
import { useTeachingPermissions } from '../teaching/useTeachingPermissions'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const userId = computed(() => userStore.userInfo?.id || 0)
const { canView, canManage: canManageAll, canEvaluate, canEdit, canDelete, canExport, canResume } = useTeachingPermissions()

const task = ref<TeachingTaskDetailData | null>(null)
const courseBreadcrumb = inject(teachingCourseBreadcrumbKey, null)
watch(task, (value) => {
  if (courseBreadcrumb) courseBreadcrumb.value = value ? { taskId: value.id, course: value.course } : null
}, { immediate: true })
const loading = ref(false)
const error = ref('')
const infoOpen = ref(false)
const infoError = ref('')
const exportingReport = ref(false)

const taskId = computed(() => Number(route.params.id))

/** 与列表页一致的权限预判 */
function canOperate(task: TeachingTaskDetailData | null, action: string): boolean {
  if (!task || !canView.value) return false
  if (!canManageAll.value && task.createdBy !== userId.value) return false
  const permissions: Record<string, boolean> = {
    evaluate: canEvaluate.value, retry: canEvaluate.value, resume: canResume.value,
    edit: canEdit.value, delete: canDelete.value, export: canExport.value,
  }
  if (!permissions[action]) return false
  if (action === 'resume') return task.status === 'interrupted'
  if (action === 'retry' && task.status === 'interrupted') return true
  if (action === 'export' && !hasGeneratedReport(task)) return false
  if (action === 'evaluate') return !!task.awaitingReview && !isActive(task)
  return !isActive(task)
}

function isActive(t: TeachingTaskDetailData): boolean {
  return ['queued', 'running', 'interrupted', 'recovering'].includes(t.status)
}
const resumeRequests = new Map<number, string>()
async function resumeTask() {
  if (!task.value || !canOperate(task.value, 'resume') || !task.value.recovery?.canResume) return
  const id = task.value.id
  const requestId = resumeRequests.get(id) ?? createUuid()
  resumeRequests.set(id, requestId)
  await teachingAgentApi.resume(id, requestId)
  resumeRequests.delete(id)
  await loadDetail()
}
async function retryDelivery() {
  if (!task.value || !canResume.value) return
  const id = task.value.id
  const key = -id
  const requestId = resumeRequests.get(key) ?? createUuid()
  resumeRequests.set(key, requestId)
  await teachingAgentApi.retryDelivery(id, requestId)
  resumeRequests.delete(key)
  await loadDetail()
}

/** 详情轮询：任务跑完自动出现报告 */
let timer: ReturnType<typeof setTimeout> | null = null
const POLL_INTERVAL = 5000

function stopPolling() {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

function schedulePolling() {
  stopPolling()
  const t = task.value
  if (!t) return
  if (t.awaitingReview || !['queued', 'running', 'recovering'].includes(t.status)) return
  timer = setTimeout(async () => {
    timer = null
    try {
      await loadDetail()
    } finally {
      schedulePolling()
    }
  }, POLL_INTERVAL)
}

async function loadDetail() {
  if (!taskId.value) return
  loading.value = true
  try {
    if (!canView.value) { error.value = '暂无 AI测评查看权限，请联系管理员授权'; return }
    task.value = await teachingAgentApi.detail(taskId.value)
    error.value = ''
  } catch (e: any) {
    error.value = e?.message || '加载任务详情失败'
  } finally {
    loading.value = false
  }
}

watch(task, () => schedulePolling(), { flush: 'post' })
watch(
  () => route.params.id,
  () => {
    error.value = ''
    if (courseBreadcrumb) courseBreadcrumb.value = null
    loadDetail()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  stopPolling()
  if (courseBreadcrumb) courseBreadcrumb.value = null
})

function back() {
  router.push('/agent-app/teaching')
}

async function refreshDetail() {
  if (task.value) await loadDetail()
}

async function handleAction(action: string, t: TeachingTaskDetailData) {
  switch (action) {
    case 'edit': {
      if (!canOperate(t, 'edit')) return
      infoError.value = ''
      infoOpen.value = true
      break
    }
    case 'export':
    case 'export:html':
    case 'export:pdf': {
      const format = action === 'export' ? 'html' : (action.replace('export:', '') as 'html' | 'pdf')
      await handleExport(t, format)
      break
    }
    case 'delete':
      handleDelete(t)
      break
    case 'retry':
      handleRetry(t)
      break
  }
}

async function saveInformation(data: Record<string, string>) {
  if (!task.value || !canOperate(task.value, 'edit')) return
  try {
    await teachingAgentApi.update(task.value.id, {
      title: data.title, course: data.course, teacher: data.teacher,
      teaching_date: data.teachingDate, stage: data.stage, grade: data.grade, subject: data.subject,
      duration: task.value.duration === '待解析' && data.duration ? data.duration : undefined,
    })
    infoOpen.value = false
    await refreshDetail()
    message.success('任务信息已更新')
  } catch (e: any) {
    infoError.value = e?.message || '保存失败'
  }
}

async function handleEvaluate(t: TeachingTaskDetailData) {
  try {
    await teachingAgentApi.start(t.id)
    await refreshDetail()
    message.success('已启动测评')
  } catch (e: any) {
    message.error(e?.message || '启动测评失败')
  }
}

async function handleRetry(t: TeachingTaskDetailData) {
  if (!canOperate(t, 'retry')) return
  const retry = async () => {
    try {
      await teachingAgentApi.retry(t.id)
      message.success('已重新开始测评')
    } catch (e: any) {
      message.error(e?.message || '重新测评失败')
    } finally {
      await refreshDetail()
    }
  }
  if (t.status !== 'interrupted') return retry()
  Modal.confirm({
    title: '重新测评',
    content: '将结束本次测评并从头开始，不沿用已有进度。是否继续？',
    okText: '重新测评', cancelText: '取消', maskClosable: false,
    onOk: retry,
  })
}

function handleDelete(t: TeachingTaskDetailData) {
  Modal.confirm({
    maskClosable: false,
    title: '删除任务',
    content: `确定删除「${t.course}」吗？删除后不可恢复。`,
    okText: '确认删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      try {
        await teachingAgentApi.remove(t.id)
        message.success('任务已删除')
        back()
      } catch (e: any) {
        message.error(e?.message || '删除失败')
      }
    },
  })
}

/** 导出报告：默认 HTML，可选 PDF */
async function handleExport(t: TeachingTaskDetailData, format: 'html' | 'pdf' = 'html') {
  if (exportingReport.value || !canOperate(t, 'export')) return
  exportingReport.value = true
  const hideLoading = message.loading('正在生成报告文件…', 0)
  try {
    const result = await teachingAgentApi.export(t.id)
    const mod = await import('../teaching/teaching-export')
    const exportTask = { ...t, ...result.taskInfo }
    if (format === 'pdf') {
      await mod.downloadAnalysisPdf(exportTask, result.content)
    }
    else
      mod.downloadAnalysisHtml(exportTask, result.content)
    message.success('报告已导出')
  } catch (e: any) {
    message.error(e?.message || '导出失败')
  } finally {
    exportingReport.value = false
    hideLoading()
  }
}
</script>

<template>
  <div class="teaching-detail-page">
    <div v-if="loading && !task" class="teaching-detail-loading">正在加载任务详情...</div>
    <a-alert v-else-if="error" type="error" :message="error" show-icon>
      <template #action>
        <a-button size="small" @click="back">返回任务列表</a-button>
      </template>
    </a-alert>
    <TeachingTaskDetailView
      v-else-if="task"
      :task="task"
      :preview-grades="route.query.preview === 'score-grades'"
      :user-id="userId"
      :evaluable="canOperate(task, 'evaluate')"
      :editable="canOperate(task, 'edit')"
      :exportable="canOperate(task, 'export')"
      :retryable="canOperate(task, 'retry')"
      :resumable="canResume"
      :resume="resumeTask"
      :delivery="retryDelivery"
      @back="back"
      @action="(action: string, t: TeachingTaskDetailData) => handleAction(action, t)"
      @evaluate="(t: TeachingTaskDetailData) => handleEvaluate(t)"
    />
    <TeachingTaskInformationDialog v-if="task" :open="infoOpen" :task="task" :error="infoError" @close="infoOpen = false" @save="saveInformation" />
  </div>
</template>

<style scoped>
.teaching-detail-page {
  min-height: 200px;
}
.teaching-detail-loading {
  padding: 48px 0;
  text-align: center;
  color: var(--ui-muted);
}
</style>
