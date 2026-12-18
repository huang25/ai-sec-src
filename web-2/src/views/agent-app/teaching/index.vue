<script setup lang="ts">
import type { TeachingTaskRecord } from '@/api/backend/api/teachingAgent'
import { HistoryOutlined, SettingOutlined, UploadOutlined } from '@ant-design/icons-vue'
import { Button, Empty, message, Modal, Spin } from 'ant-design-vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { teachingAgentApi } from '@/api/backend/api/teachingAgent'
import { useUserStore } from '@/store/modules/user'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import SemiPagination from '@kousum/semi-ui-vue/dist/pagination'
import TeachingOperationLogs from './TeachingOperationLogs.vue'
import TeachingRuleLibrary from './TeachingRuleLibrary.vue'
import TeachingTaskDrawer from './TeachingTaskDrawer.vue'
import TeachingTaskFilters from './TeachingTaskFilters.vue'
import TeachingTaskInformationDialog from './TeachingTaskInformationDialog.vue'
import TeachingTaskMenu from './TeachingTaskMenu.vue'
import TeachingResumeButton from './TeachingResumeButton.vue'
import TeachingCourseCover from './TeachingCourseCover.vue'
import courseEvaluateIcon from '@/assets/images/teaching/figma/course-evaluate.svg'
import courseSelectedIcon from '@/assets/images/teaching/figma/course-selected.svg'
import courseMetaDot from '@/assets/images/teaching/figma/course-meta-dot.svg'
import TeachingEvaluationLoading from './TeachingEvaluationLoading.vue'
import TeachingWorkbenchSummary from './TeachingWorkbenchSummary.vue'
import { useTeaching } from './useTeaching'
import { hasGeneratedReport, teachingTaskStatus as taskStatus, teachingStateLabels as stateLabels } from './teaching-utils'
import dayjs from 'dayjs'
import { useTeachingPermissions } from './useTeachingPermissions'

const userStore = useUserStore()
const router = useRouter()
const userId = computed(() => userStore.userInfo?.id || 0)
const { canView, canManage: canManageAll, canEvaluate, canResume, canEdit, canDelete, canSubmit, canExport, canRule, canLog } = useTeachingPermissions()

const {
  tasks,
  visibleTasks,
  loading,
  summary,
  filters,
  page,
  pageSize,
  total,
  loadTasks,
  loadSummary,
  removeTask,
  startTask,
  batchStartTask,
  retryTask,
  resumeTask,
  updateTask,
} = useTeaching()

const drawerOpen = ref(false)
const ruleLibraryOpen = ref(false)
const operationLogsOpen = ref(false)
const exportingReport = ref(false)
const infoDialogOpen = ref(false)
const infoError = ref('')
const editingTask = ref<TeachingTaskRecord | null>(null)
const selectedCourses = ref<number[]>([])
const batchSelectionMode = ref(false)
const evaluationConfirmOpen = ref(false)

/**
 * 接收筛选器补丁并写回 reactive filters。
 * filters 由 useTeaching 创建，其内部 watch(filters, deep) 会自动加载列表并重置页码，
 * 因此这里只需做属性赋值，不能再整体替换对象（会丢失响应式引用）。
 */
function applyFilters(patch: Record<string, string>) {
  Object.assign(filters, patch)
}

const selectableCourses = ref<TeachingTaskRecord[]>([])
const selectedCourseRecords = ref<Record<number, TeachingTaskRecord>>({})
const selectionLoading = ref(false)
const selectionError = ref('')
let selectionRequest = 0

const allCoursesSelected = computed(() =>
  selectableCourses.value.length > 0
  && selectableCourses.value.every(task => selectedCourses.value.includes(task.id)),
)
const partiallySelected = computed(() => !allCoursesSelected.value && selectedCourses.value.length > 0)
/** 跨页保存课程快照，当前页的最新状态优先用于确认与可测评校验。 */
const selectedEligible = computed(() => {
  const latest = new Map(tasks.value.map(task => [task.id, task]))
  return selectedCourses.value
    .map(id => latest.get(id) || selectedCourseRecords.value[id])
    .filter((task): task is TeachingTaskRecord => !!task && taskStatus(task) === 'awaiting_review')
})
function clearCourseSelection() {
  selectedCourses.value = []
  selectedCourseRecords.value = {}
  evaluationConfirmOpen.value = false
}
async function loadSelectableCourses() {
  const request = ++selectionRequest
  selectableCourses.value = []
  selectionError.value = ''
  if (!canEvaluate.value || !batchSelectionMode.value) { selectionLoading.value = false; return }
  selectionLoading.value = true
  const snapshot = { ...filters }
  try {
    const collected = new Map<number, TeachingTaskRecord>()
    let nextPage = 1
    let remaining = true
    while (remaining) {
      const result = await teachingAgentApi.list({
        page: nextPage, pageSize: 50,
        query: snapshot.query || undefined, teacher: snapshot.teacher || undefined,
        status: snapshot.status as TeachingTaskRecord['status'] || undefined,
        stage: snapshot.stage || undefined, grade: snapshot.grade || undefined,
        subject: snapshot.subject || undefined,
        start: snapshot.start || undefined, end: snapshot.end || undefined,
      })
      if (request !== selectionRequest || !canEvaluate.value || !batchSelectionMode.value) return
      for (const task of result.items) {
        if (taskStatus(task) === 'awaiting_review') collected.set(task.id, task)
      }
      remaining = nextPage * 50 < result.total
      if (remaining && !result.items.length) throw new Error('课程列表发生变化，请重试')
      nextPage++
    }
    selectableCourses.value = [...collected.values()]
  } catch (error: any) {
    if (request === selectionRequest) selectionError.value = error?.message || '读取全部课程失败，请重试'
  } finally {
    if (request === selectionRequest) selectionLoading.value = false
  }
}
function toggleSelectAllCourses() {
  if (!canEvaluate.value || !batchSelectionMode.value || loading.value || selectionLoading.value || !selectableCourses.value.length) return
  if (allCoursesSelected.value) { clearCourseSelection(); return }
  selectedCourses.value = selectableCourses.value.map(task => task.id)
  selectedCourseRecords.value = Object.fromEntries(selectableCourses.value.map(task => [task.id, task]))
}
function toggleBatchSelection() {
  batchSelectionMode.value = !batchSelectionMode.value
  clearCourseSelection()
  void loadSelectableCourses()
}
watch(filters, () => {
  clearCourseSelection()
  void loadSelectableCourses()
}, { deep: true })
watch(canEvaluate, value => {
  if (!value) {
    batchSelectionMode.value = false
    clearCourseSelection()
    void loadSelectableCourses()
  }
})
onBeforeUnmount(() => { selectionRequest++ })
function openEvaluationConfirm() {
  if (!canEvaluate.value || !batchSelectionMode.value || !selectedEligible.value.length) return
  evaluationConfirmOpen.value = true
}
function toggleCourseSelection(task: TeachingTaskRecord, checked: boolean) {
  if (!canEvaluate.value || !batchSelectionMode.value || selectionLoading.value || taskStatus(task) !== 'awaiting_review') return
  if (checked) {
    selectedCourseRecords.value[task.id] = task
    selectedCourses.value = [...new Set([...selectedCourses.value, task.id])]
  } else {
    selectedCourses.value = selectedCourses.value.filter(id => id !== task.id)
    delete selectedCourseRecords.value[task.id]
  }
}

async function confirmEvaluation() {
  if (!canEvaluate.value || !batchSelectionMode.value || !selectedEligible.value.length) {
    evaluationConfirmOpen.value = false
    return
  }
  const requested = [...selectedEligible.value]
  if (!requested.length) {
    evaluationConfirmOpen.value = false
    return
  }
  try {
    const res = await batchStartTask(requested.map(t => t.id))
    if (res.failed?.length) {
      message.error(`已受理 ${res.started} 门，${res.failed.length} 门失败：${res.failed.map(f => `「${f.name}」${f.reason}`).join('；')}`)
    }
    else {
      message.success(`已启动 ${res.started} 门课程的测评`)
    }
  }
  catch (e: any) {
    message.error(e?.message || '批量启动测评失败')
  }
  evaluationConfirmOpen.value = false
  clearCourseSelection()
  selectableCourses.value = []
  batchSelectionMode.value = false
}

function formatCourseDate(value: string) {
  const date = dayjs(value)
  return date.isValid() ? date.format('YYYY-MM-DD HH:mm:ss') : '—'
}

/**
 * 前端权限预判，逐条对齐后端 TeachingAgentService.canOperate。
 * 后端仍会二次校验，这里只用于按钮可见性，避免显示必然 403 的入口。
 */
function canOperate(task: TeachingTaskRecord, action: string): boolean {
  if (!task || !canView.value) return false
  if (!canManageAll.value && task.createdBy !== userId.value) return false
  const permissions: Record<string, boolean> = {
    evaluate: canEvaluate.value, retry: canEvaluate.value, resume: canResume.value,
    edit: canEdit.value, delete: canDelete.value, export: canExport.value,
  }
  if (!permissions[action]) return false
  if (action === 'resume') return taskStatus(task) === 'interrupted'
  if (action === 'export' && !hasGeneratedReport(task)) return false
  if (action === 'evaluate') return !!task.awaitingReview && !isActive(task)
  return !isActive(task)
}

/** 与后端 isActive 一致：仅排队/处理中的任务不允许编辑/删除/重试等变更操作 */
function isActive(task: TeachingTaskRecord): boolean {
  return ['queued', 'running', 'interrupted', 'recovering'].includes(task.status)
}

function openDetail(task: TeachingTaskRecord) {
  router.push({ path: `/agent-app/teaching-detail/${task.id}` })
}

function handleAction(action: string, task: TeachingTaskRecord) {
  if (!canOperate(task, action.startsWith('export') ? 'export' : action)) return
  switch (action) {
    case 'edit':
      editingTask.value = task
      infoError.value = ''
      infoDialogOpen.value = true
      break
    case 'export':
      handleExport(task)
      break
    case 'export:html':
      handleExport(task, 'html')
      break
    case 'export:pdf':
      handleExport(task, 'pdf')
      break
    case 'delete':
      handleDelete(task)
      break
    case 'retry':
      handleRetry(task)
      break
    case 'evaluate':
      handleEvaluate(task)
      break
  }
}

async function handleEvaluate(task: TeachingTaskRecord) {
  try {
    await startTask(task.id)
    await loadTasks()
    message.success('已启动测评')
  }
  catch (e: any) {
    message.error(e?.message || '启动测评失败')
  }
}

async function handleRetry(task: TeachingTaskRecord) {
  try {
    await retryTask(task.id)
    await loadTasks()
    message.success('已重新排队')
  }
  catch (e: any) {
    message.error(e?.message || '重试失败')
  }
}

async function handleDelete(task: TeachingTaskRecord) {
  Modal.confirm({
    maskClosable: false,
    title: '删除任务',
    content: `确定删除「${task.course}」吗？删除后不可恢复。`,
    okText: '确认删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      try {
        await removeTask(task.id)
        message.success('任务已删除')
      }
      catch (e: any) {
        message.error(e?.message || '删除失败')
      }
    },
  })
}

/** 导出报告：默认 HTML，可选 PDF */
async function handleExport(task: TeachingTaskRecord, format: 'html' | 'pdf' = 'html') {
  if (exportingReport.value || !canOperate(task, 'export')) return
  exportingReport.value = true
  const hideLoading = message.loading('正在生成报告文件…', 0)
  try {
    const result = await teachingAgentApi.export(task.id)
    const mod = await import('./teaching-export')
    const exportTask = { ...task, ...result.taskInfo }
    if (format === 'pdf') {
      await mod.downloadAnalysisPdf(exportTask, result.content)
    }
    else {
      mod.downloadAnalysisHtml(exportTask, result.content)
    }
    message.success('报告已导出')
  }
  catch (e: any) {
    message.error(e?.message || '导出失败')
  }
  finally {
    exportingReport.value = false
    hideLoading()
  }
}

async function handleInfoSave(data: Record<string, string>) {
  if (!editingTask.value) {
    return
  }
  // duration 仅在任务仍为「待解析」且用户填了合法值时才提交；
  // 其他情况一律不传，避免后端「已有时长数据」校验把编辑信息操作整单打断
  const pending = editingTask.value.duration === '待解析'
  const duration = pending && data.duration ? data.duration : undefined
  try {
    await updateTask(editingTask.value.id, {
      title: data.title,
      course: data.course,
      teacher: data.teacher,
      teaching_date: data.teachingDate,
      stage: data.stage,
      grade: data.grade,
      subject: data.subject,
      duration,
      // 编辑抽屉仅在「待评测/失败」状态带 template_id；其他状态缺省沿用原规则快照
      template_id: data.template_id,
    })
    message.success('任务信息已更新')
    infoDialogOpen.value = false
    editingTask.value = null
    // 补录时长会改变累计处理时长统计，一并刷新摘要
    if (duration) {
      await loadSummary()
    }
  }
  catch (e: any) {
    infoError.value = e?.message || '保存失败'
  }
}

/**
 * 抽屉内已完成「上传媒体 + 创建任务」两步提交，emit('submit') 无参数，这里仅刷新列表与统计
 */
async function handleSubmit() {
  await Promise.all([loadTasks(), loadSummary()])
}

function handleNotify(msg: string) {
  message.info(msg)
}

/** 统计面板 Teleport 目标（#ay-page-header-actions）出现在 DOM 后再挂载，避免 Teleport 找不到目标 */
const headerActionsReady = ref(false)
onMounted(() => {
  if (!canView.value) return
  // 布局壳同一渲染周期即可查到；若路由懒加载时壳层先渲染，这里必然已存在
  headerActionsReady.value = !!document.getElementById('ay-page-header-actions')
  loadTasks()
  loadSummary()
})
</script>

<template>
  <div v-if="canView" class="teach-workbench">
    <!-- 标题、描述与统计共用布局壳页头，统一主副标题间距。 -->
    <Teleport v-if="headerActionsReady" to="#ay-page-header-actions">
      <TeachingWorkbenchSummary :summary="summary" />
    </Teleport>

    <Teleport v-if="headerActionsReady" to="#ay-page-header-description">
      <span>{{ canEvaluate ? '选择有权限管理的课程启动测评，查看报告与教学洞察。' : '上传课程音视频并选择规则，等待有执行权限的用户安排测评。' }}</span>
    </Teleport>

    <div class="teach-hero">
      <div class="teach-hero-copy">

        <Button v-if="canSubmit" type="primary" class="teach-hero-upload" @click="drawerOpen = true">
          <template #icon>
            <UploadOutlined />
          </template>
          上传课程
        </Button>
      </div>
            <div v-if="canEvaluate || canRule || canLog" class="teach-toolbar-actions">
              <Button v-if="canLog" @click="operationLogsOpen = true"><template #icon><HistoryOutlined /></template>操作日志</Button>
              <Button v-if="canRule" @click="ruleLibraryOpen = true"><template #icon><SettingOutlined /></template>测评规则库</Button>
              <Button v-if="canEvaluate" :aria-pressed="batchSelectionMode" @click="toggleBatchSelection">{{ batchSelectionMode ? '取消选择' : '批量选择' }}</Button>
              <Button v-if="batchSelectionMode && selectedEligible.length" type="primary" class="teach-batch-btn" @click="openEvaluationConfirm">批量测评（{{ selectedEligible.length }}）</Button>
            </div>
    </div>

    <!-- 任务面板 -->
    <section class="teach-task-panel">
      <div class="teach-task-toolbar">
        <TeachingTaskFilters
          :model-value="filters"
          :admin="canManageAll"
          @update:model-value="applyFilters"
        >

        </TeachingTaskFilters>
      </div>

      <div v-if="batchSelectionMode && canEvaluate" class="teach-batch-selection-bar">
        <button
          class="teach-batch-select-all"
          type="button"
          role="checkbox"
          :aria-checked="allCoursesSelected ? true : partiallySelected ? 'mixed' : false"
          :disabled="loading || selectionLoading || !selectableCourses.length"
          @click="toggleSelectAllCourses"
        >
          <img v-if="allCoursesSelected" :src="courseSelectedIcon" width="20" height="20" alt="" />
          <span v-else class="teach-course-select-empty" :class="{ 'is-mixed': partiallySelected }" />
          <span>{{ allCoursesSelected ? '取消全选' : '全选' }}</span>
        </button>
        <span v-if="selectionLoading" class="teach-batch-selection-note" role="status">正在读取全部课程…</span>
        <span v-else-if="selectionError" class="teach-batch-selection-error" role="alert">{{ selectionError }} <Button type="link" @click="loadSelectableCourses">重试</Button></span>
        <span v-else-if="selectedEligible.length" class="teach-batch-selection-note">已选 {{ selectedEligible.length }} 门课程</span>
      </div>

      <!-- 课程卡片 -->
      <Spin :spinning="loading">
        <div v-if="visibleTasks.length" class="teach-course-grid">
          <article v-for="record in visibleTasks" :key="record.id" class="teach-course-card">
            <div class="teach-course-media">
              <button class="teach-course-cover-link" type="button" :aria-label="`查看课程：${record.course || record.title}`" @click="openDetail(record)">
                <TeachingCourseCover :task="record" />
              </button>
              <span class="teach-course-status-overlay" :data-status="taskStatus(record)" :role="['queued', 'running'].includes(taskStatus(record)) ? 'status' : undefined">
                <TeachingEvaluationLoading v-if="['queued', 'running'].includes(taskStatus(record))" />
                {{ stateLabels[taskStatus(record)] || record.status }}
              </span>
            </div>
            <div class="teach-course-info">
              <button class="teach-course-title" type="button" :title="record.course || record.title" @click="openDetail(record)">{{ record.course || record.title || '未命名课程' }}</button>
              <div class="teach-course-meta" :title="`${record.teacher || '未填写教师'} · ${record.grade || '未填写年级'} · ${record.subject || '未填写学科'}`">
                <span>{{ record.teacher || '未填写教师' }}</span><img :src="courseMetaDot" width="2" height="2" alt="" />
                <span>{{ record.grade || '未填写年级' }}</span><img :src="courseMetaDot" width="2" height="2" alt="" />
                <span>{{ record.subject || '未填写学科' }}</span>
              </div>
              <div class="teach-course-footer">
                <time class="teach-course-date" :datetime="record.createdAt">{{ formatCourseDate(record.createdAt) }}</time>
                <button
                  v-if="batchSelectionMode && canEvaluate && taskStatus(record) === 'awaiting_review'"
                  class="teach-course-select"
                  type="button"
                  role="checkbox"
                  :aria-checked="selectedCourses.includes(record.id)"
                  :disabled="selectionLoading || loading"
                  :aria-label="`选择课程：${record.course || record.title}`"
                  @click="toggleCourseSelection(record, !selectedCourses.includes(record.id))"
                ><img v-if="selectedCourses.includes(record.id)" :src="courseSelectedIcon" width="20" height="20" alt="" /><span v-else class="teach-course-select-empty" /></button>
                <div v-else-if="!batchSelectionMode" class="teach-course-actions">
                  <Button v-if="canOperate(record, 'evaluate') && taskStatus(record) === 'awaiting_review'" type="link" @click="handleAction('evaluate', record)"><img :src="courseEvaluateIcon" alt="" width="20" height="20" />开始测评</Button>
                  <Button v-else-if="taskStatus(record) === 'failed' && canOperate(record, 'retry')" type="link" @click="handleAction('retry', record)"><img :src="courseEvaluateIcon" alt="" width="20" height="20" />重新测评</Button>
                  <TeachingResumeButton v-else-if="taskStatus(record) === 'interrupted'" type="link"
                    :available="!!record.recovery?.canResume" :permitted="canOperate(record, 'resume')" :resume="() => resumeTask(record.id)" />
                  <TeachingTaskMenu
                    :editable="canOperate(record, 'edit')"
                    :exportable="canOperate(record, 'export')"
                    :deletable="canOperate(record, 'delete')"
                    @action="(key: string) => handleAction(key, record)"
                  />
                </div>
              </div>
            </div>
          </article>
        </div>
        <Empty v-else class="teach-course-empty" description="暂无课程，上传课程后将在此展示" />
      </Spin>

    <!-- 分页 -->
    <div class="teach-pagination">
      <span>共 {{ total }} 条任务</span>
      <div>
        <SemiPagination
          class-name="console-pagination"
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          @page-change="page = $event"
        />
      </div>
      </div>
    </section>

    <!-- 批量测评确认 -->
    <ConsoleDialog
      :open="evaluationConfirmOpen"
      title="启动课程测评"
      ok-text="确认开始测评"
      cancel-text="取消"
      @ok="confirmEvaluation"
      @cancel="evaluationConfirmOpen = false"
    >
      <p class="teach-muted">
        即将测评 {{ selectedEligible.length }} 门课程，各课程沿用上传时选择的规则。
      </p>
      <div class="teach-evaluation-confirm">
        <div v-for="task in selectedEligible" :key="task.id">
          <strong>{{ task.course }}</strong>
          <small>{{ task.teacher || '' }}</small>
        </div>
      </div>
    </ConsoleDialog>

    <!-- 上传抽屉 -->
    <TeachingTaskDrawer
      :open="drawerOpen"
      :teacher="userStore.userInfo?.nickname || ''"
      @close="drawerOpen = false"
      @submit="handleSubmit"
    />

    <!-- 编辑信息弹窗 -->
    <TeachingTaskInformationDialog
      :open="infoDialogOpen"
      :task="editingTask || { id: 0, status: '', course: '' }"
      :error="infoError"
      @close="infoDialogOpen = false"
      @save="handleInfoSave"
    />

    <!-- 规则库 -->
    <TeachingRuleLibrary
      :open="ruleLibraryOpen"
      :admin="canRule"
      @close="ruleLibraryOpen = false"
      @notify="handleNotify"
    />

    <!-- 操作日志 -->
    <TeachingOperationLogs
      :open="operationLogsOpen"
      :admin="canLog"
      @close="operationLogsOpen = false"
    />
  </div>
  <Empty v-else description="暂无 AI测评查看权限，请联系管理员授权" />
</template>

<style src="./teaching.less" />
