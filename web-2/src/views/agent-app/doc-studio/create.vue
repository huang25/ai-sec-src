<script lang="ts" setup>
import type { DocMaterial, DocTemplate } from '@/api/backend/api/docStudio'
import { ArrowLeftOutlined } from '@ant-design/icons-vue'
import { Button, message, Select } from 'ant-design-vue'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  DOC_MATERIAL_MAX_BYTES,
  DOC_MATERIAL_MAX_COUNT,
  docStudioApi,
} from '@/api/backend/api/docStudio'
import courseEvaluateIcon from '@/assets/images/teaching/figma/course-evaluate.svg'
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue'
import { Icon } from '@/components/basic/icon'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import { createSubmissionKeyTracker } from './doc-studio-state'
import { canUseTemplate, formatSize, MATERIAL_EXTENSIONS, templateVersionName } from './doc-studio-utils'
import '@/styles/doc-studio.less'

defineOptions({ name: 'DocStudioCreate' })

const route = useRoute()
const router = useRouter()

const userStore = useUserStore()
const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
const canSubmit = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:submit'))

// ---------------------------------------------------------------------------
// 数据
// ---------------------------------------------------------------------------
const templates = ref<DocTemplate[]>([])
const templatesLoading = ref(true)

/** 只消费已启用且编制通过的明确版本。 */
const availableTemplates = computed(() => templates.value.filter(canUseTemplate))

const selectedId = ref<number | ''>('')
const title = ref('')
const notes = ref('')
const materials = ref<DocMaterial[]>([])
const errors = ref<{ template?: string, materials?: string, form?: string }>({})
const submitting = ref(false)
const uploading = ref(false)
const submissionKeys = createSubmissionKeyTracker()

const selectedTemplate = computed(() => availableTemplates.value.find(item => item.id === selectedId.value) ?? null)

/** 从模板中心「使用模板」进入（带 templateId），用于「返回」按钮的跳转目标 */
const cameFromTemplates = ref(false)

/** 正在编辑的原文档 id（「修改后重新生成」带 docId 进入；空表示新建） */
const editingDocId = ref<number | null>(null)

const editing = computed(() => editingDocId.value != null)

// ---------------------------------------------------------------------------
// 初始化：模板列表就绪后，按 query 预选模板 / 回填编辑文档
// ---------------------------------------------------------------------------
async function init() {
  try {
    templates.value = await docStudioApi.listAllTemplates()
  }
  catch (error: any) {
    errors.value.form = error?.message || '模板加载失败'
  }
  finally {
    templatesLoading.value = false
  }
  if (!canSubmit.value) {
    return
  }

  // 从模板中心「使用模板」跳转过来
  const templateId = route.query.templateId ? Number(route.query.templateId) : Number.NaN
  if (Number.isFinite(templateId) && templateId > 0) {
    cameFromTemplates.value = true
    const template = availableTemplates.value.find(item => item.id === templateId)
    if (template) {
      selectedId.value = template.id
    }
  }

  // 「修改后重新生成」：按 docId 回填原文档内容，提交时走 regenerate
  const docId = route.query.docId ? Number(route.query.docId) : Number.NaN
  if (Number.isFinite(docId) && docId > 0) {
    try {
      const record = await docStudioApi.document(docId)
      editingDocId.value = record.id
      selectedId.value = record.templateId ?? availableTemplates.value[0]?.id ?? ''
      title.value = record.title
      notes.value = record.instruction ?? ''
      materials.value = record.materials ?? []
    }
    catch (error: any) {
      errors.value.form = error?.message || '原文档加载失败'
    }
  }
  else if (!selectedId.value) {
    selectedId.value = availableTemplates.value[0]?.id ?? ''
  }
}

/** 返回：编辑态回到详情页；从模板中心进入则回到模板中心；否则回到文档列表 */
function goBack() {
  if (editingDocId.value != null) {
    router.push(`/agent-app/doc-studio/detail/${editingDocId.value}`)
    return
  }
  if (cameFromTemplates.value) {
    router.push('/agent-app/doc-studio/templates')
  }
  else {
    router.push('/agent-app/doc-studio')
  }
}

// ---------------------------------------------------------------------------
// 素材上传
// ---------------------------------------------------------------------------
/** 选择素材：逐份上传（真实落盘供 AI 解析） */
async function onMaterialsChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) {
    return
  }

  errors.value.materials = ''
  uploading.value = true
  const invalid: string[] = []
  try {
    for (const file of files) {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (!MATERIAL_EXTENSIONS.includes(extension)) {
        invalid.push(`不支持 ${file.name} 的文件格式`)
        continue
      }
      if (!file.size) {
        invalid.push(`${file.name} 是空文件`)
        continue
      }
      if (file.size > DOC_MATERIAL_MAX_BYTES) {
        invalid.push(`单个文件不能超过 100 MB（${file.name}）`)
        continue
      }
      if (materials.value.length >= DOC_MATERIAL_MAX_COUNT) {
        invalid.push(`每个任务最多添加 ${DOC_MATERIAL_MAX_COUNT} 份素材`)
        break
      }
      if (materials.value.some(item => item.fileName === file.name && item.size === file.size)) {
        continue
      }
      const uploaded = await docStudioApi.uploadMaterial(file, file.name)
      materials.value = [...materials.value, uploaded]
    }
    if (invalid.length) {
      errors.value.materials = invalid.join('；')
    }
  }
  catch (error: any) {
    errors.value.materials = error?.message || '素材上传失败'
  }
  finally {
    uploading.value = false
  }
}

function removeMaterial(index: number) {
  materials.value = materials.value.filter((_, i) => i !== index)
}

function onTemplateSelect(value: unknown) {
  selectedId.value = (value as number | undefined) ?? ''
  if (errors.value.template) {
    errors.value.template = ''
  }
}

// ---------------------------------------------------------------------------
// 提交生成
// ---------------------------------------------------------------------------
/**
 * 开始生成：提交 AI-DOC 工作流。
 *
 * 素材必填；提交后跳转详情页展示生成过程，完成后可下载 Word。
 * 若处于「修改后重新生成」的编辑态，则提交编辑后的内容到原文档（regenerate）。
 */
async function generate() {
  errors.value = {}
  const template = selectedTemplate.value
  if (!template) {
    errors.value.template = '请选择一个已启用且编制通过的模板版本'
    return
  }
  if (!materials.value.length) {
    errors.value.materials = '请至少上传一份素材'
    return
  }
  if (submitting.value) {
    return
  }

  submitting.value = true
  const materialKeys = materials.value.map(item => item.objectKey)
  const targetId = editingDocId.value
  const payload = {
    title: title.value.trim() || `${template.name} · 新文档`,
    templateId: template.id,
    templateVersionId: template.compiledVersionId!,
    instruction: notes.value.trim() || undefined,
    materialKeys,
  }
  const idempotencyKey = submissionKeys.keyFor({ documentId: targetId, ...payload })
  try {
    let result: { id: number }
    if (targetId == null) {
      result = await docStudioApi.createDocument({
        ...payload,
        idempotency_key: idempotencyKey,
        autoStart: true,
      })
    }
    else {
      result = await docStudioApi.regenerate(targetId, {
        ...payload,
        idempotency_key: idempotencyKey,
      })
    }
    message.success(targetId == null ? '任务已创建，正在生成文档' : '已按新内容重新生成')
    router.push(`/agent-app/doc-studio/detail/${result.id}`)
  }
  catch (error: any) {
    errors.value.form = error?.message || (targetId == null ? '生成任务提交失败' : '重新生成失败')
  }
  finally {
    submitting.value = false
  }
}

onMounted(() => {
  init()
})
</script>

<template>
  <div class="ds-scope doc-studio-page">
    <p v-if="!canSubmit" class="ds-empty" role="status">
      暂无 AI 文档生成使用权限，请联系管理员授权。
    </p>

    <template v-else>
      <!-- 返回与页头 -->
      <Button class="doc-studio-detail-back" type="text" @click="goBack">
        <ArrowLeftOutlined /> {{ editing ? '返回文档详情' : cameFromTemplates ? '返回模板列表' : '返回文档列表' }}
      </Button>
      <div class="ds-heading">
        <div>
          <h1>{{ editing ? '修改文档' : '创建一份新文档' }}</h1>
          <p>{{ editing ? '调整模板、素材与要求后重新生成。' : '' }}</p>
        </div>
      </div>

      <div class="ds-compose">
        <section class="ds-panel ds-form">
          <div class="ds-form-section">
            <h3><span>01</span>选择文档模板</h3>
            <div class="ds-fields">
              <div class="ds-field">
                <label>文档模板 <b>*</b></label>
                <Select
                  :value="selectedId || undefined"
                  :status="errors.template ? 'error' : undefined"
                  :disabled="templatesLoading || submitting || uploading"
                  :loading="templatesLoading"
                  placeholder="请选择模板"
                  @update:value="onTemplateSelect"
                >
                  <Select.Option v-for="item in availableTemplates" :key="item.id" :value="item.id">
                    {{ item.category }} / {{ item.name }} · {{ templateVersionName(item) }}
                  </Select.Option>
                </Select>
                <p v-if="errors.template" class="ds-field-error" role="alert">
                  {{ errors.template }}
                </p>
              </div>
              <div class="ds-field">
                <label>文档名称 <small>选填，可自动命名</small></label>
                <ConsoleInput v-model:value="title" :maxlength="100" :disabled="submitting" placeholder="例如：2026 年数字化教学应用研究报告" />
              </div>
            </div>
            <p v-if="!templatesLoading && !availableTemplates.length" class="ds-note">
              暂无可用模板，请先到模板中心上传并通过自动编制，再启用模板。
            </p>
          </div>

          <div class="ds-form-section">
            <h3><span>02</span>添加文档素材</h3>
            <label class="ds-drop">
              <Icon class="icon" icon="ant-design:cloud-upload-outlined" />
              <strong>{{ uploading ? '上传中…' : '点击上传，或将文件选择后添加' }}</strong>
              <span>Word、PDF、PPT、Excel、TXT、Markdown</span>
              <small>最多 {{ DOC_MATERIAL_MAX_COUNT }} 份，每份不超过 {{ Math.round(DOC_MATERIAL_MAX_BYTES / 1024 / 1024) }} MB</small>
              <input type="file" multiple :disabled="uploading || submitting" accept=".docx,.pdf,.pptx,.xlsx,.txt,.md,.png,.jpg,.jpeg" @change="onMaterialsChange" />
            </label>
            <ul v-if="materials.length" class="ds-files">
              <li v-for="(file, index) in materials" :key="file.objectKey">
                <Icon class="icon" icon="ant-design:file-outlined" />
                <span>{{ file.fileName }}</span>
                <small>{{ formatSize(file.size) }}</small>
                <button type="button" :disabled="uploading || submitting" :aria-label="`移除 ${file.fileName}`" @click="removeMaterial(index)">
                  <Icon class="icon" icon="ant-design:close-outlined" />
                </button>
              </li>
            </ul>
            <p v-if="errors.materials" class="ds-field-error" role="alert">
              {{ errors.materials }}
            </p>
          </div>

          <div class="ds-form-section">
            <h3><span>03</span>补充生成要求 <small>选填</small></h3>
            <ConsoleInput
              v-model:value="notes"
              multiline
              :rows="4"
              :maxlength="4000"
              :disabled="submitting"
              placeholder="说明文档用途、重点内容或写作要求。例如：面向项目评审，重点说明实施计划，未提供的数据请留空。"
            />
          </div>

          <p v-if="errors.form" class="ds-field-error" role="alert">
            {{ errors.form }}
          </p>

          <div class="ds-submit">
            <span>{{ materials.length }} 份素材 · 输出 1 份 Word</span>
            <button
              class="ds-btn primary"
              type="button"
              :disabled="!selectedTemplate || !materials.length || submitting || uploading"
              @click="generate"
            >
              <img :src="courseEvaluateIcon" alt="" width="20" height="20" />
              {{ submitting ? '提交中…' : editing ? '重新生成' : '开始生成' }}
            </button>
          </div>
        </section>

        <aside class="ds-compose-aside">
          <div class="ds-panel ds-template-summary">
            <span class="ds-eyebrow">OUTPUT PREVIEW</span>
            <h3>从一开始，就有标准</h3>
            <!-- <div class="ds-preview-sheet">
              <span>Word 文档结构</span>
              <h2>{{ selectedTemplate?.name || '选择模板' }}</h2>
              <div v-for="(heading, index) in selectedTemplate?.headings || []" :key="heading">
                <b><span class="ds-heading-no">{{ String(index + 1).padStart(2, '0') }}</span>{{ heading }}</b>
                <i /><i />
              </div>
            </div> -->
            <p>{{ selectedTemplate?.description || '选择模板后，这里展示它的章节结构。' }}</p>
            <div class="ds-benefit"><Icon class="icon" icon="ant-design:check-circle-outlined" />沿用模板结构与排版</div>
            <div class="ds-benefit"><Icon class="icon" icon="ant-design:check-circle-outlined" />多份素材合并生成一份文档</div>
            <div class="ds-benefit"><Icon class="icon" icon="ant-design:check-circle-outlined" />缺失事实提示补充，不擅自编造</div>
          </div>
          <!-- <p class="ds-note">
            自动执行：读取素材 → 整合内容 → 填充模板 → 机器验收。验收通过后可下载 Word；资料不足会结束本次执行并列出缺项，补充后可重新提交。
          </p> -->
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 表单步骤区：样式口径参考 TeachingTaskDrawer 的 teach-form-section */
.ds-form-section {
  margin-bottom: 28px;
}
.ds-form-section h3 {
  display: flex;
  align-items: center;
  margin: 0 0 16px;
  color: var(--ui-text);
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
}
.ds-form-section h3 span {
  display: inline-block;
  width: 24px;
  height: 24px;
  margin-right: 8px;
  border-radius: 50%;
  background: #eef2ff;
  color: var(--ui-accent);
  font-size: 12px;
  line-height: 24px;
  text-align: center;
}
.ds-form-section h3 small {
  margin-left: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 400;
}
.ds-fields {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}
.ds-field {
  display: grid;
  gap: 6px;
}
/* 重置 doc-studio.less 中 .ds-form label 的旧块级样式，避免与新栅格叠加 */
.ds-field label {
  margin: 0;
  color: var(--ui-secondary);
  font-size: 13px;
}
.ds-field label b {
  color: var(--ui-danger);
}
.ds-field label small {
  margin-left: 4px;
  color: var(--ui-muted);
}
.ds-form-section .ds-note {
  margin: 12px 0 0;
}
.ds-field-error {
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 18px;
  margin: 4px 0 0;
}
@media (max-width: 640px) {
  .ds-fields {
    grid-template-columns: 1fr;
  }
}
</style>
