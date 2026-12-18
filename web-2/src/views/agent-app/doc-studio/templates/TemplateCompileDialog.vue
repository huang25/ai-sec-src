<script setup lang="ts">
import type { CompilePoller } from '../doc-studio-state'
import type { DocTemplate, DocTemplateField } from '@/api/backend/api/docStudio'
import { Button, Input, message, Select } from 'ant-design-vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { docStudioApi } from '@/api/backend/api/docStudio'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import {
  compilePhase,
  compilePhaseName,
  editableTemplateFields,
  isCompileActive,
  pollTemplateCompile,
  shortTaskId,
  templateVersionName,
  validationMessages,
} from '../doc-studio-state'

const props = defineProps<{ open: boolean, templateId: number | null, editable: boolean }>()
const emit = defineEmits<{ (e: 'close'): void, (e: 'changed'): void }>()
const detail = ref<DocTemplate | null>(null)
const fields = ref<DocTemplateField[]>([])
const loading = ref(false)
const submitting = ref(false)
const polling = ref(false)
const timedOut = ref(false)
const error = ref('')
let requestSeq = 0
let poller: CompilePoller | null = null

const phase = computed(() => compilePhase(detail.value))
const phaseName = computed(() => compilePhaseName(phase.value))
const busy = computed(() => submitting.value || polling.value)
const batchId = computed(() => detail.value?.compileExecutionId ?? detail.value?.compileRun?.compileExecutionId ?? null)
const runId = computed(() => detail.value?.runId ?? detail.value?.compileRun?.runId ?? null)

function stopPolling() {
  poller?.stop()
  poller = null
  polling.value = false
}

function applyTemplate(template: DocTemplate, notify = true) {
  const statusChanged = detail.value?.compileStatus !== template.compileStatus
  detail.value = template
  fields.value = editableTemplateFields(template)
  if (notify && statusChanged)
    emit('changed')
}

function describeFailure(template: DocTemplate) {
  return validationMessages(template.compileReport).join('；')
    || template.compileRun?.error
    || '请查看编制验收记录后重试。'
}

function startPolling(id: number) {
  stopPolling()
  polling.value = true
  timedOut.value = false
  poller = pollTemplateCompile({
    fetch: () => docStudioApi.template(id),
    onUpdate: (template) => {
      if (template.id !== id)
        return
      applyTemplate(template)
      const next = compilePhase(template)
      if (next === 'accepted')
        message.success('模板编制与自动验收通过')
      else if (next === 'validation_failed')
        error.value = `编制完成但验收未通过：${describeFailure(template)}`
      else if (next === 'run_failed')
        error.value = `工作流运行失败：${describeFailure(template)}`
    },
    onTimeout: () => {
      polling.value = false
      timedOut.value = true
    },
    onError: (text) => {
      polling.value = false
      error.value = `状态刷新失败：${text}`
    },
  })
}

function closeDialog() {
  stopPolling()
  emit('close')
}

watch(() => [props.open, props.templateId] as const, async ([open, id]) => {
  const seq = ++requestSeq
  if (!open || id == null) {
    stopPolling()
    return
  }
  stopPolling()
  loading.value = true
  detail.value = null
  fields.value = []
  error.value = ''
  timedOut.value = false
  try {
    const result = await docStudioApi.template(id)
    if (seq !== requestSeq)
      return
    applyTemplate(result, false)
    if (isCompileActive(compilePhase(result)))
      startPolling(id)
  }
  catch (e: any) {
    if (seq === requestSeq)
      error.value = e?.message || '模板详情加载失败'
  }
  finally {
    if (seq === requestSeq)
      loading.value = false
  }
}, { immediate: true })

onBeforeUnmount(stopPolling)

async function compile() {
  if (!props.editable || !detail.value || busy.value)
    return
  const id = detail.value.id
  if (isCompileActive(compilePhase(detail.value))) {
    startPolling(id)
    return
  }
  submitting.value = true
  error.value = ''
  timedOut.value = false
  try {
    const submitted = await docStudioApi.submitTemplateCompile(id, {
      overrides: fields.value.map(({ key, label, policy, hint }) => ({ key, label, policy, hint })),
    })
    applyTemplate({ ...(detail.value as DocTemplate), ...submitted }, false)
    emit('changed')
    const next = compilePhase(submitted)
    if (isCompileActive(next)) {
      message.info(`已提交自动编制，等待编制引擎执行`)
      startPolling(id)
    }
    else if (next === 'accepted') {
      message.success('模板编制与自动验收通过')
    }
    else {
      error.value = `提交返回的批次未通过：${describeFailure(submitted)}`
    }
  }
  catch (e: any) {
    error.value = `编制提交未完成：${e?.message || '未知错误'}。模板已保留，可重试提交，不会重复登记模板。`
    try {
      applyTemplate(await docStudioApi.template(id))
    }
    catch { }
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <ConsoleDialog :open="open" title="模板字段与自动编制" :width="780" :mask-closable="false" @close="!submitting && closeDialog()">
    <a-spin :spinning="loading">
      <template v-if="detail">
        <h3>{{ detail.name }} · {{ templateVersionName(detail) }}</h3>
        <p class="ds-note">{{ phaseName }}。编制会自动校验并试渲染，不包含人工暂停或审批。</p>
        <p v-if="batchId || runId" class="ds-note">
          编制批次 {{ shortTaskId(batchId) }} · PI 运行 {{ shortTaskId(runId) }}
          <template v-if="polling">（自动刷新中）</template>
        </p>
        <p class="ds-note">“可留白”允许无值；“人工填写”永不由 AI 写入。</p>
        <div class="ds-compile-fields">
          <section v-for="field in fields" :key="field.key" class="ds-compile-field">
            <div class="ds-compile-field-head">
              <code>{{ field.key }} · {{ field.kind === 'table_row' ? '动态表' : field.kind === 'section' ? '正文章节' : field.kind === 'tick' ? '勾选项' : '文本' }}</code>
              <Select v-model:value="field.policy" :disabled="!editable || busy" aria-label="字段策略">
                <Select.Option value="optional">可留白</Select.Option>
                <Select.Option value="manual">人工填写 · 不写入</Select.Option>
              </Select>
            </div>
            <label>展示名称<Input v-model:value="field.label" :disabled="!editable || busy" :maxlength="100" /></label>
            <label>填写提示<Input v-model:value="field.hint" :disabled="!editable || busy" :maxlength="1000" /></label>
            <p v-if="field.policy === 'manual'" class="ds-note">此区域仅供人工填写，生成时保持留白。</p>
            <p v-if="field.columns?.length" class="ds-note">动态表列：{{ (field.columns ?? []).map(column => `${column.label}${column.required ? '（必填）' : ''}`).join(' / ') }}</p>
          </section>
          <p v-if="!fields.length" class="ds-note">暂无候选字段。可尝试自动编制，或根据验收报告调整原模板后重新上传。</p>
        </div>
        <p v-if="detail.contract?.review" class="ds-note">
          AI 语义审阅：接受 {{ detail.contract.review.accepted }} 项
          <template v-if="detail.contract.review.rejected.length">
            ，忽略 {{ detail.contract.review.rejected.length }} 项（{{ detail.contract.review.rejected.map(item => item.reason).slice(0, 3).join('；') }}）
          </template>
          <template v-else>，无忽略项</template>
        </p>
      </template>
      <p v-if="timedOut" class="ds-alert" role="status">
        已停止自动刷新，但编制可能仍在运行。可稍后重新打开该模板继续查看，不需要重复提交。
      </p>
      <p v-if="error" class="ds-alert" role="alert">{{ error }}</p>
    </a-spin>
    <template #footer>
      <div class="ds-compile-actions">
        <Button :disabled="submitting" @click="closeDialog">关闭</Button>
        <Button v-if="editable" type="primary" :loading="busy" :disabled="loading || !detail || busy" @click="compile">
          {{ polling
            ? '编制中…'
            : submitting
              ? '提交中…'
              : isCompileActive(phase)
                ? '继续查询编制状态'
                : phase === 'accepted' ? '重新编制并验收' : '编制并自动验收' }}
        </Button>
      </div>
    </template>
  </ConsoleDialog>
</template>
