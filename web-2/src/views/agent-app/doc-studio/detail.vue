<script lang="ts" setup>
import type { DocDocumentDetail } from '@/api/backend/api/docStudio'
import { ArrowLeftOutlined } from '@ant-design/icons-vue'
import { Button } from 'ant-design-vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { docStudioApi } from '@/api/backend/api/docStudio'
import { Icon } from '@/components/basic/icon'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import TeachingEvaluationLoading from '@/views/agent-app/teaching/TeachingEvaluationLoading.vue'
import DocxDocumentPreview from './DocxDocumentPreview.vue'
import { ACTIVE_STATUS, DOCUMENT_STAGES, documentStageIndex, documentStageName, downloadDocument, formatTime, statusName, statusTone, templateVersionName } from './doc-studio-utils'
import '@/styles/doc-studio.less'

defineOptions({ name: 'DocStudioDetail' })
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
const canView = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:list'))
const canSubmit = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:submit'))
const detail = ref<DocDocumentDetail | null>(null)
const detailLoading = ref(false)
const loadError = ref('')
const taskId = computed(() => Number(route.params.id))
const validated = computed(() => detail.value?.validation?.passed === true)
const downloadable = computed(() => {
  const current = detail.value
  if (!current || current.status !== 'done') {
    return false
  }
  return current.downloadable ?? (validated.value && !!current.docxUrl)
})
const currentStageIndex = computed(() => documentStageIndex(detail.value?.stage))
const isProcessing = computed(() => detail.value ? ACTIVE_STATUS.includes(detail.value.status) : false)
const isFailedStatus = computed(() => ['failed', 'interrupted', 'validation_failed'].includes(detail.value?.status ?? ''))
const progressTitle = computed(() => {
  const status = detail.value?.status
  if (!status) {
    return ''
  }
  if (ACTIVE_STATUS.includes(status)) {
    return '文档正在一步步成形'
  }
  if (status === 'needs_input') {
    return '还需要一些资料，让内容更完整'
  }
  if (status === 'cancelled') {
    return '本次生成已取消'
  }
  if (status === 'validation_failed') {
    return '验收未通过，未交付正式文档'
  }
  if (status === 'done') {
    if (!detail.value?.validation) {
      return '该任务缺少机器验收记录'
    }
    if (detail.value.validation.passed !== true) {
      return '验收未通过，未交付正式文档'
    }
    return '文档已完成，但产物暂不可用'
  }
  return '生成暂未完成，素材已保留'
})
const progressHint = computed(() => {
  const current = detail.value
  if (!current) {
    return ''
  }
  if (current.error && !ACTIVE_STATUS.includes(current.status)) {
    return current.error
  }
  if (current.status === 'needs_input') {
    return '请按缺项清单补充素材后重新提交，不会在后台等待人工确认。'
  }
  if (current.status === 'cancelled') {
    return '可以修改输入并创建新的任务。'
  }
  if (current.status === 'validation_failed') {
    return '可查看「生成提示」中的警告项，修正后重新生成。'
  }
  if (current.status === 'done') {
    if (!current.validation) {
      return '历史任务没有机器验收记录，无法确认产物质量，也不提供下载与预览；请重新生成。'
    }
    if (current.validation.passed !== true) {
      return '机器验收未通过，未交付正式文档；请修正后重新生成。'
    }
    return '产物文件暂时不可用，请稍后刷新或重新生成。'
  }
  return '任务正在后台处理，处理完成后将自动展示文档。'
})
const detailWarnings = computed(() => {
  const warnings = (detail.value?.summary as { warnings?: unknown } | null)?.warnings
  const machineWarnings = detail.value?.validation?.warnings ?? []
  return [...new Set([...machineWarnings, ...(Array.isArray(warnings) ? warnings.filter((item): item is string => typeof item === 'string') : [])])]
})
let detailTimer: ReturnType<typeof setTimeout> | null = null
let disposed = false
let requestSeq = 0

function stopPolling() {
  if (detailTimer) { clearTimeout(detailTimer); detailTimer = null }
}
function scheduleDetailPolling() {
  stopPolling()
  const current = detail.value
  if (disposed || !current || !ACTIVE_STATUS.includes(current.status))
    return
  const seq = requestSeq
  detailTimer = setTimeout(async () => {
    detailTimer = null
    try {
      const result = await docStudioApi.document(current.id)
      if (!disposed && seq === requestSeq) {
        detail.value = result
        loadError.value = ''
      }
    }
    catch {
      if (!disposed && seq === requestSeq)
        loadError.value = '状态刷新失败，保留上次结果，将继续重试。'
    }
    finally {
      if (!disposed && seq === requestSeq)
        scheduleDetailPolling()
    }
  }, 5000)
}
async function loadDetail() {
  const id = taskId.value
  const seq = ++requestSeq
  stopPolling()
  if (!Number.isInteger(id) || id < 1) {
    loadError.value = '缺少有效文档标识'
    return
  }
  detailLoading.value = true
  loadError.value = ''
  detail.value = null
  try {
    const result = await docStudioApi.document(id)
    if (!disposed && seq === requestSeq)
      detail.value = result
  }
  catch (error: any) {
    if (!disposed && seq === requestSeq)
      loadError.value = error?.message || '详情加载失败'
  }
  finally {
    if (!disposed && seq === requestSeq) {
      detailLoading.value = false
      scheduleDetailPolling()
    }
  }
}
watch(() => route.params.id, () => loadDetail(), { immediate: true })
onBeforeUnmount(() => { disposed = true; requestSeq++; stopPolling() })
function back() { router.push('/agent-app/doc-studio') }
function regenerate(record: DocDocumentDetail) {
  if (canSubmit.value && !ACTIVE_STATUS.includes(record.status))
    router.push({ path: '/agent-app/doc-studio/create', query: { docId: record.id } })
}
</script>

<template>
  <div class="ds-scope doc-studio-page">
    <p v-if="!canView" class="ds-empty" role="status">暂无 AI 文档生成访问权限，请联系管理员授权。</p>
    <template v-else>
      <Button class="doc-studio-detail-back" type="text" @click="back"><ArrowLeftOutlined /> 返回文档列表</Button>
      <div class="ds-heading"><div><h1>文档详情</h1><p>查看真实执行阶段、机器验收与最终 Word 文档。流程自动执行，不设人工暂停。</p></div></div>
      <a-alert v-if="loadError" type="error" :message="loadError" show-icon><template #action><Button size="small" @click="loadDetail">刷新</Button></template></a-alert>
      <a-spin :spinning="detailLoading">
        <template v-if="detail">
          <section class="ds-panel ds-detail-head">
            <div class="ds-actions"><span class="ds-word-icon">W</span><div><h2>{{ detail.title }}</h2><p>{{ detail.templateName }} · {{ formatTime(detail.createdAt) }}</p></div></div>
            <div class="ds-actions">
              <span class="ds-status" :class="statusTone(detail)"><i />{{ statusName(detail) }}</span>
              <Button v-if="downloadable" class="ds-btn primary" type="primary" @click="downloadDocument(detail)"><Icon class="icon" icon="ant-design:download-outlined" />下载</button>
              <Button v-if="!ACTIVE_STATUS.includes(detail.status) && canSubmit"  @click="regenerate(detail)">{{ detail.status === 'needs_input' ? '补充素材后重新提交' : '修改后重新生成' }}</button>
            </div>
          </section>
          <div class="ds-detail-layout">
            <section class="ds-paper-area">
              <div class="ds-preview-bar"><span>{{ downloadable ? '文档预览' : '生成过程' }}</span><small>{{ downloadable ? 'A4 · Word' : '真实执行状态 · 每 5 秒刷新' }}</small></div>
              <DocxDocumentPreview v-if="downloadable && detail.docxUrl" :src="detail.docxUrl" label="最终 Word 文档" />
              <div v-else class="ds-progress-body" role="status">
                <div class="ds-progress-inner" :class="{ failed: isFailedStatus }">
                  <TeachingEvaluationLoading v-if="isProcessing" :size="48" />
                  <div v-else class="ds-progress-symbol"><Icon class="icon" :icon="detail.status === 'cancelled' ? 'ant-design:stop-outlined' : 'ant-design:file-outlined'" /></div>
                  <strong>{{ progressTitle }}</strong>
                  <p>{{ progressHint }}</p>
                  <p class="ds-note">当前阶段：{{ documentStageName(detail.stage) }}</p>
                  <ol class="ds-stage-list">
                    <li v-for="(stage, index) in DOCUMENT_STAGES" :key="stage.key" :class="{ active: isProcessing && index === currentStageIndex, complete: isProcessing && currentStageIndex >= 0 && index < currentStageIndex }"><span>{{ index + 1 }}</span>{{ stage.label }}</li>
                  </ol>
                  <p v-if="isProcessing" class="ds-note">未上报的阶段不会推测为完成。</p>
                </div>
              </div>
            </section>
            <aside>
              <section class="ds-panel ds-detail-info">
                <h3>任务信息</h3>
                <dl>
                  <dt>输出格式</dt><dd>Word（.docx）</dd>
                  <dt>使用模板</dt><dd>{{ detail.templateName }}</dd>
                  <dt>模板版本</dt><dd>{{ templateVersionName({ version: detail.templateVersion }) }}</dd>
                </dl>
                <h3>输入素材 <small>{{ detail.materials.length }} 份</small></h3>
                <div v-for="file in detail.materials" :key="file.objectKey" class="ds-material"><Icon class="icon" icon="ant-design:file-outlined" /><span>{{ file.fileName }}</span></div>
                <h3>补充要求</h3><p>{{ detail.instruction || '未填写补充要求' }}</p>
              </section>
              <section v-if="detailWarnings.length" class="ds-panel ds-detail-info"><h3>生成提示</h3><p v-for="(item, index) in detailWarnings" :key="index">{{ item }}</p></section>
            </aside>
          </div>
        </template>
      </a-spin>
      <p class="ds-footnote"><Icon class="icon" icon="ant-design:lock-outlined" />{{ isSuperAdmin ? '管理员视图 · 可查看全部文档' : '个人视图 · 仅展示本人生成的文档' }}<span>AI 生成内容为参考稿，请核对后使用</span></p>
    </template>
  </div>
</template>
