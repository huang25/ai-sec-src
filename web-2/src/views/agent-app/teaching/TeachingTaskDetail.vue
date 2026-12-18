<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, watch } from 'vue'
import { Button, Dropdown, Menu } from 'ant-design-vue'
import type { MenuProps } from 'ant-design-vue'
import { ArrowLeftOutlined, FileTextOutlined, FilePdfOutlined } from '@ant-design/icons-vue'
import type { TeachingTaskDetail } from '@/api/backend/api/teachingAgent'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import PiRecoveryActions from '@/components/business/pi-recovery/PiRecoveryActions.vue'
import ClassroomEvaluationReport from './ClassroomEvaluationReport.vue'
import TeachingCourseCover from './TeachingCourseCover.vue'
import TeachingEvaluationLoading from './TeachingEvaluationLoading.vue'
import TeachingResumeButton from './TeachingResumeButton.vue'
import type { ClassroomReport } from './classroom-evaluation'
import { hasGeneratedReport, teachingTaskStatus, teachingStateLabels as stateLabels } from './teaching-utils'
import playIcon from '@/assets/images/teaching/figma/report-play.svg'
import downloadIcon from '@/assets/images/teaching/figma/report-download.svg'
import reportHeadingIcon from '@/assets/images/teaching/figma/report-heading.svg'

const props = defineProps<{
  task: TeachingTaskDetail | null
  userId: number
  evaluable: boolean
  previewGrades?: boolean
  editable?: boolean
  exportable?: boolean
  retryable?: boolean
  resumable?: boolean
  resume?: () => Promise<unknown>
  delivery?: () => Promise<unknown>
}>()
const emit = defineEmits(['back', 'action', 'evaluate'])
const playerOpen = ref(false)
const media = ref<HTMLMediaElement | null>(null)
const playbackError = ref(false)
const report = computed(() => props.task?.report as { unifiedReport?: ClassroomReport } | null)
const status = computed(() => props.task ? teachingTaskStatus(props.task) : '')
const isFailed = computed(() => status.value === 'failed')
const isDone = computed(() => status.value === 'done')
const isProcessing = computed(() => ['queued', 'running', 'recovering'].includes(status.value))
const ruleName = computed(() => report.value?.unifiedReport?.rule?.name || String(props.task?.ruleSnapshot?.name || ''))
const courseMeta = computed(() => [
  props.task?.teacher || '未填写教师',
  [props.task?.stage, props.task?.grade].filter(Boolean).join(' / '),
  props.task?.subject,
  props.task?.teachingDate,
].filter(Boolean))
const progressTitle = computed(() => {
  if (status.value === 'awaiting_review') return '等待开始测评'
  if (isFailed.value) return '测评失败'
  if (status.value === 'interrupted') return '测评已中断'
  if (status.value === 'recovering') return '正在恢复测评'
  return '课程正在处理中'
})
const progressHint = computed(() => {
  if (status.value === 'awaiting_review') return '课程已上传，等待有权限的用户开始测评。'
  if (isFailed.value) return '本次测评未能完成，可重新测评。'
  if (status.value === 'interrupted') return props.task?.recovery?.canResume
    ? '可继续测评，保留已完成的进度。' : '可重新测评，或联系管理员处理后继续。'
  return '任务正在后台处理，处理完成后将自动展示报告。'
})
const exportItems: MenuProps['items'] = [
  { key: 'export:html', label: 'HTML 网页', icon: () => h(FileTextOutlined) },
  { key: 'export:pdf', label: 'PDF 文档', icon: () => h(FilePdfOutlined) },
]
function action(kind: string) { if (props.task) emit('action', kind, props.task) }
function closePlayer() {
  media.value?.pause()
  playerOpen.value = false
}
function openPlayer() {
  playbackError.value = false
  playerOpen.value = true
}
function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
watch(() => props.task?.id, closePlayer)
onBeforeUnmount(() => media.value?.pause())
</script>

<template>
  <div v-if="task" class="teach-detail">
    <Button class="teach-detail-back" type="text" @click="emit('back')"><ArrowLeftOutlined /> 返回任务列表</Button>
    <section class="teach-course-overview" aria-label="课程信息">
      <button class="teach-video-preview" :aria-label="task.mediaType === 'video' ? '播放课程视频' : '播放课程音频'" @click="openPlayer">
        <TeachingCourseCover :key="task.id" :task="task" :source-url="task.mediaUrl || ''" />
        <img class="teach-preview-play" :src="playIcon" alt="" width="40" height="40" />
      </button>
      <div class="teach-course-information">
        <div class="teach-course-summary">
          <span class="teach-detail-status" :class="status">{{ stateLabels[status] || status }}</span>
          <span v-if="ruleName">{{ ruleName }}</span>
          <span class="teach-meta-dot" v-if="ruleName" aria-hidden="true" />
          <time :datetime="task.updatedAt">{{ dateLabel(task.updatedAt) }}</time>
        </div>
        <h1>{{ task.course }}</h1>
        <p class="teach-course-meta"><template v-for="(item, index) in courseMeta" :key="index"><span v-if="index" class="teach-meta-dot" aria-hidden="true" /><span>{{ item }}</span></template></p>
      </div>
      <div class="teach-detail-actions">
        <TeachingResumeButton v-if="status === 'interrupted' && resume" :available="!!task.recovery?.canResume"
          :permitted="!!resumable" :resume="resume" />
        <Button v-if="isFailed && retryable" type="primary" @click="action('retry')">重新测评</Button>
        <Button v-else-if="status === 'interrupted' && retryable" @click="action('retry')">重新测评</Button>
        <PiRecoveryActions v-if="resume && isDone && task.recovery?.canDeliver" :status="status" :available="false"
          :permitted="!!resumable" :resume="resume"
          :can-deliver="!!task.recovery?.canDeliver" :delivery="delivery" />
        <Button v-if="editable" @click="action('edit')">编辑信息</Button>
        <Dropdown v-if="hasGeneratedReport(task) && exportable !== false" :trigger="['click']" placement="bottomRight">
          <Button type="primary"><img :src="downloadIcon" alt="" width="16" height="16" /> 导出报告</Button>
          <template #overlay><Menu :items="exportItems" @click="({ key }) => action(String(key))" /></template>
        </Dropdown>
      </div>
    </section>

    <section class="teach-report-surface" :class="{ 'is-empty-result': !isDone }">
      <header class="teach-report-heading">
        <h2><img :src="reportHeadingIcon" alt="" width="22" height="22" /><span>AI课程评测报告</span></h2>
      </header>
      <div v-if="!isDone" class="teach-result-progress" :class="{ failed: isFailed }" role="status">
        <div>
          <TeachingEvaluationLoading v-if="isProcessing" :size="48" />
          <strong>{{ progressTitle }}</strong>
          <p>{{ progressHint }}</p>
        </div>
        <Button v-if="evaluable && status === 'awaiting_review'" type="primary" @click="emit('evaluate', task)">开始测评</Button>
      </div>
      <ClassroomEvaluationReport v-if="report || isDone" :key="task.id" :task="task as any" :report="report" :preview-grades="previewGrades" />
    </section>

    <ConsoleDialog :open="playerOpen" :title="task.course" :description="task.mediaType === 'video' ? '查看课程原始视频。' : '收听课程原始音频。'" :width="960" :footer="null" destroy-on-close @cancel="closePlayer">
      <div class="teach-video-player">
        <template v-if="task.mediaUrl && !playbackError">
          <video v-if="task.mediaType === 'video'" ref="media" :src="task.mediaUrl" controls autoplay playsinline preload="metadata" @error="playbackError = true" />
          <audio v-else ref="media" :src="task.mediaUrl" controls autoplay preload="metadata" @error="playbackError = true" />
        </template>
        <p v-else role="status">{{ playbackError ? '媒体暂时无法播放，请刷新页面后重试。' : '媒体地址暂不可用，请刷新页面后重试。' }}</p>
      </div>
    </ConsoleDialog>
  </div>
</template>

<style scoped>
.teach-detail { width: 100%; min-width: 0; color: var(--ui-text, #262626); }
.teach-detail-back { margin: -8px 0 16px -12px; color: var(--ui-secondary, #4d4d4d); }
.teach-course-overview { display: grid; grid-template-columns: 260px minmax(0, 1fr) auto; align-items: start; gap: 16px; margin-bottom: 34px; }
.teach-video-preview { position: relative; width: 260px; aspect-ratio: 16 / 9; padding: 0; overflow: hidden; border: 1px solid #e9eaf1; border-radius: 11px; background: #f4f4f8; cursor: pointer; }
.teach-video-preview :deep(.teach-course-cover) { border-radius: 10px; }
.teach-preview-play { position: absolute; z-index: 3; width: 40px; height: 40px; top: 50%; left: 50%; transform: translate(-50%, -50%); }
.teach-video-preview:focus-visible { outline: 2px solid var(--ui-accent, #4a53f8); outline-offset: 3px; }
.teach-course-information { min-width: 0; }
.teach-course-summary, .teach-course-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 14px; line-height: 22px; color: var(--ui-secondary); }
.teach-course-information h1 { margin: 10px 0 8px; font-size: 28px; line-height: 40px; font-weight: 600; color: var(--ui-text); overflow-wrap: anywhere; }
.teach-course-meta { margin: 0; }
.teach-meta-dot { width: 2px; height: 2px; flex: 0 0 2px; border-radius: 50%; background: #4d4d4d; }
.teach-detail-status { padding: 3px 8px; font-size: 12px; font-weight: 500; line-height: 18px; border-radius: 4px; color: #fff; background: var(--ui-accent, #4a53f8); }
.teach-detail-status.done { background: var(--ui-success, #2ac8a0); }
.teach-detail-status.failed { background: var(--ui-danger, #ff6048); }
.teach-detail-status.awaiting_review { background: var(--ui-warning, #ffab00); }
.teach-detail-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.teach-detail-actions :deep(button) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.teach-report-surface { container-type: inline-size; min-height: 360px; overflow: clip; border: 1px solid #e5edf8; border-radius: 16px; background: radial-gradient(ellipse 72% 420px at 14% 0, #c8e6ffb3, transparent 80%), radial-gradient(ellipse 65% 360px at 100% 0, #cfdaffb3, transparent 78%), radial-gradient(ellipse 85% 460px at 45% 170px, #dbf6ff80, transparent 85%), #f5f8fc; }
.teach-report-heading { display: flex; align-items: center; justify-content: flex-start; padding: 22px 32px; background: #ffffff38; }
.teach-report-heading h2 { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 18px; line-height: 22px; font-weight: 600; }
.teach-report-heading h2 img { display: block; flex: 0 0 auto; }
.teach-report-surface { --report-title-gradient: linear-gradient(90deg, #0044cb, #5654f3); }
.teach-report-heading h2 span { background: var(--report-title-gradient); background-clip: text; -webkit-background-clip: text; color: transparent; }
.teach-result-progress { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin: 24px; padding: 24px; background: #fff; border-radius: 8px; }
.teach-result-progress strong { font-size: 16px; color: var(--ui-text); }
.teach-result-progress p { margin: 8px 0 0; color: var(--ui-secondary); font-size: 14px; overflow-wrap: anywhere; }
.teach-result-progress.failed { border-left: 3px solid var(--ui-danger, #ff6048); }
.teach-report-surface.is-empty-result { display: flex; flex-direction: column; }
.is-empty-result .teach-result-progress { flex: 1; flex-direction: column; justify-content: center; gap: 32px; margin: 0; padding: 32px; border: 0; border-radius: 0; background: transparent; text-align: center; }
.is-empty-result .teach-result-progress > div { display: flex; flex-direction: column; align-items: center; gap: 16px; min-width: 0; max-width: 480px; }
.is-empty-result .teach-result-progress strong { font-size: 18px; line-height: 28px; font-weight: 600; }
.is-empty-result .teach-result-progress p { margin: 0; line-height: 22px; }
.is-empty-result .teach-result-progress :deep(button) { flex-shrink: 0; }
.is-empty-result .teach-result-progress :deep(.ant-btn-primary) { background: var(--ui-accent); box-shadow: none; }
.teach-video-player { display: flex; justify-content: center; align-items: center; min-height: 160px; }
.teach-video-player video { display: block; width: 100%; max-height: calc(100dvh - 340px); background: #1a1a1a; border-radius: 8px; }
.teach-video-player audio { width: 100%; }
.teach-video-player p { color: var(--ui-muted); text-align: center; }
@media (max-width: 1200px) { .teach-course-overview { grid-template-columns: 260px minmax(0, 1fr); } .teach-detail-actions { grid-column: 2; } .teach-video-preview { grid-row: 1 / 3; } }
@media (max-width: 640px) { .teach-course-overview { grid-template-columns: 1fr; gap: 16px; margin-bottom: 24px; } .teach-video-preview { width: 100%; max-width: 360px; grid-row: auto; } .teach-detail-actions { grid-column: 1; } .teach-course-information h1 { font-size: 28px; line-height: 32px; } .teach-result-progress { margin: 16px; padding: 16px; flex-wrap: wrap; } }
@container (max-width: 540px) { .teach-report-heading { padding-inline: 24px; } }
</style>
