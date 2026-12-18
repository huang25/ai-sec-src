<script lang="ts" setup>
import type { DocTemplate } from '@/api/backend/api/docStudio'
import { Button, message } from 'ant-design-vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { docStudioApi } from '@/api/backend/api/docStudio'
import { Icon } from '@/components/basic/icon'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import DocxDocumentPreview from '../DocxDocumentPreview.vue'
import { canUseTemplate, compileStatusName, compileStatusTone, templateVersionName } from '../doc-studio-state'
import TemplateCompileDialog from './TemplateCompileDialog.vue'
import TeachingEvaluationLoading from '@/views/agent-app/teaching/TeachingEvaluationLoading.vue'
import '@/styles/doc-studio.less'

defineOptions({ name: 'DocTemplatePreview' })
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const isAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
const canSubmit = computed(() => isAdmin.value || hasPermission('agent-app:doc-studio:submit'))
const canEdit = computed(() => canSubmit.value && !!template.value && (isAdmin.value || template.value.createdBy === Number(userStore.userInfo.id)))
const template = ref<DocTemplate | null>(null)
const docxUrl = ref('')
const loading = ref(false)
const loadError = ref('')
const compileOpen = ref(false)
const showTrial = ref(true)
let disposed = false
let requestSeq = 0
function goBack() {
  router.push('/agent-app/doc-studio/templates')
}

async function loadPreview() {
  const id = Number(route.params.id)
  const seq = ++requestSeq
  if (!Number.isInteger(id) || id < 1) {
    loadError.value = '缺少有效模板标识'
    return
  }
  loading.value = true
  loadError.value = ''
  try {
    const [detail, download] = await Promise.all([docStudioApi.template(id), docStudioApi.templateDownload(id)])
    if (disposed || seq !== requestSeq) {
      return
    }
    template.value = detail
    docxUrl.value = download.url
  }
  catch (error: any) {
    if (!disposed && seq === requestSeq) {
      loadError.value = error?.message || '模板加载失败'
      message.error(loadError.value)
    }
  }
  finally {
    if (!disposed && seq === requestSeq) {
      loading.value = false
    }
  }
}
onMounted(loadPreview)
function saveFile(url: string, fileName: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.target = '_blank'
  anchor.click()
}

/** 下载编制后的文档（编制版本试渲染产物）；模板尚无编制产物时回退为下载模板原件。 */
async function downloadTemplate() {
  if (!template.value) {
    return
  }
  try {
    let result: { url: string, fileName: string }
    if (template.value.previewUrl) {
      result = { url: template.value.previewUrl, fileName: template.value.fileName }
    }
    else {
      message.warning('该模板暂无编制后的文档，已改为下载模板原件')
      result = await docStudioApi.templateDownload(template.value.id)
    }
    saveFile(result.url, result.fileName)
  }
  catch (error: any) {
    message.error(error?.message || '模板下载失败')
  }
}

const isCompiling = computed(() => template.value?.compileStatus === 'compiling')
let compileTimer: ReturnType<typeof setTimeout> | null = null
function scheduleCompileRefresh() {
  if (compileTimer || disposed) {
    return
  }
  compileTimer = setTimeout(async () => {
    compileTimer = null
    if (disposed || !isCompiling.value) {
      return
    }
    await loadPreview()
    scheduleCompileRefresh()
  }, 10000)
}
watch(isCompiling, (active) => {
  if (active) {
    scheduleCompileRefresh()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  disposed = true
  requestSeq++
  if (compileTimer) {
    clearTimeout(compileTimer)
    compileTimer = null
  }
})
</script>

<template>
  <div class="ds-scope doc-template-preview-page">
    <div class="ds-actions">
      <button class="back-btn" type="button" @click="goBack">
        <Icon class="icon" icon="ant-design:arrow-left-outlined" />返回模板列表
      </button>
    </div>
    <div class="ds-heading">
      <div><h1>{{ template?.name || '模板预览' }}</h1><p>{{ template?.description || '查看模板原件与字段策略。' }}</p></div>
      <div v-if="template" class="ds-actions" style="display: flex;flex-wrap: nowrap">
        <Button @click="downloadTemplate">下载</Button>
        <!-- <Button :disabled="canEdit && isCompiling" @click="compileOpen = true">{{ canEdit ? '修改编制' : '查看字段策略' }}</Button> -->
        <Button v-if="canSubmit" type="primary" :disabled="!canUseTemplate(template)" @click="router.push({ path: '/agent-app/doc-studio/create', query: { templateId: template.id } })">使用此模板</Button>
      </div>
    </div>
    <a-spin :spinning="loading">
      <p v-if="loadError" class="ds-alert" role="alert">
        {{ loadError }} <button class="ds-link" type="button" @click="loadPreview">
          重试
        </button>
      </p>
      <template v-if="template">
        <section class="ds-preview-meta">
          <div class="ds-actions">
            <span class="ds-status" :class="template.status === 'enabled' ? 'done' : 'cancelled'">{{ template.status === 'enabled' ? '已启用' : '已停用' }}</span>
            <span class="ds-status" :class="compileStatusTone(template.compileStatus)">
              <TeachingEvaluationLoading v-if="template.compileStatus === 'compiling'" :size="15" />
              {{ compileStatusName(template.compileStatus) }}
            </span>
          </div>
          <dl>
            <div><dt>版本</dt><dd>{{ templateVersionName(template) }}</dd></div>
            <div><dt>所属分类</dt><dd>{{ template.category }}</dd></div>
            <div><dt>字段数量</dt><dd>{{ template.contract?.fields.length ?? template.placeholderCount }} 个</dd></div>
            <div><dt>模板文件</dt><dd>{{ template.fileName }}</dd></div>
            <div><dt>文件大小</dt><dd>{{ template.fileSize }}</dd></div>
          </dl>
          <p v-if="!canUseTemplate(template)" class="ds-note">只有已启用且编制通过的模板版本可以用于生成文档。原件与失败报告仍可查看。</p>
        </section>
        <div class="ds-actions" style="margin-bottom: 16px">
          <Button :type="!showTrial || !template.previewUrl ? 'primary' : 'default'" @click="showTrial = false">
            模板原件
          </Button>
          <Button :type="showTrial && template.previewUrl ? 'primary' : 'default'" :disabled="!template.previewUrl" @click="showTrial = true">
            自动试渲染
          </Button>
        </div>
        <DocxDocumentPreview v-if="docxUrl" :src="showTrial && template.previewUrl ? template.previewUrl : docxUrl" :label="showTrial && template.previewUrl ? '模板自动试渲染预览' : 'Word 模板原件预览'" />
      </template>
    </a-spin>
    <TemplateCompileDialog :open="compileOpen" :template-id="template?.id ?? null" :editable="canEdit" @close="compileOpen = false" @changed="loadPreview" />
  </div>
</template>
