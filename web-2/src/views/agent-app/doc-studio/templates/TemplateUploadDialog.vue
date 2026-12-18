<script lang="ts" setup>
import type { DocCategory, DocTemplate, DocTemplateUploadResult } from '@/api/backend/api/docStudio'
import { UploadOutlined } from '@ant-design/icons-vue'
import { Button, Input, message, Select, Upload } from 'ant-design-vue'
import { computed, ref, watch } from 'vue'
import { DOC_TEMPLATE_MAX_BYTES, docStudioApi } from '@/api/backend/api/docStudio'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import { Icon } from '@/components/basic/icon'
import { editableTemplateFields } from '../doc-studio-state'
import FileCenterPicker from './FileCenterPicker.vue'

defineOptions({ name: 'TemplateUploadDialog' })

const props = defineProps<{
  open: boolean
  categories: DocCategory[]
  template?: DocTemplate | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved'): void
}>()

const errors = ref<{ file?: string, name?: string, category?: string, form?: string }>({})
const saving = ref(false)
const uploading = ref(false)
const replacing = ref(false)
const source = ref<'local' | 'filecenter' | ''>('')
const uploaded = ref<DocTemplateUploadResult | null>(null)
const originalFileName = ref('')

function closeDialog() {
  emit('close')
}

const form = ref<{
  id?: number
  name: string
  category: string
  description: string
  fileName: string
  objectKey: string
}>({ name: '', category: '', description: '', fileName: '', objectKey: '' })

const title = computed(() => (form.value.id ? '编辑模板' : '上传新模板'))

/** 打开时按「编辑 / 新增」初始化表单 */
watch(
  () => props.open,
  (open) => {
    if (!open) {
      return
    }
    errors.value = {}
    uploaded.value = null
    source.value = ''
    const record = props.template
    originalFileName.value = record?.fileName ?? ''
    form.value = record
      ? {
          id: record.id,
          name: record.name,
          category: record.category,
          description: record.description ?? '',
          fileName: record.fileName,
          objectKey: '',
        }
      : {
          name: '',
          category: props.categories[0]?.name ?? '',
          description: '',
          fileName: '',
          objectKey: '',
        }
    replacing.value = false
  },
  { immediate: true },
)

async function acceptFile(file: File, from: 'local' | 'filecenter'): Promise<boolean> {
  if (!/\.docx$/i.test(file.name)) {
    errors.value.file = '不支持该文件格式，模板仅支持 .docx'
    return false
  }
  if (file.size > DOC_TEMPLATE_MAX_BYTES) {
    errors.value.file = '单个文件不能超过 30 MB'
    return false
  }

  uploading.value = true
  errors.value.file = ''
  try {
    const result = await docStudioApi.uploadTemplate(file, file.name)
    uploaded.value = result
    source.value = from
    form.value.fileName = file.name
    form.value.objectKey = result.objectKey
    if (!form.value.name) {
      form.value.name = result.docTitle || file.name.replace(/\.docx$/i, '')
    }
    replacing.value = false
  }
  catch (e: any) {
    errors.value.file = e?.message || '模板解析失败'
  }
  finally {
    uploading.value = false
  }
  return false
}

function beforeUpload(file: File): Promise<boolean> {
  return acceptFile(file, 'local')
}

function onPickFileCenter(file: File) {
  acceptFile(file, 'filecenter')
}

function removeFile() {
  uploaded.value = null
  source.value = ''
  form.value.fileName = ''
  form.value.objectKey = ''
  replacing.value = false
}

/** 编辑模式：展开文件选择器以替换原件（保存后需重新编制，版本号 +1） */
function startReplace() {
  errors.value.file = ''
  uploaded.value = null
  source.value = ''
  replacing.value = true
}

/** 编辑模式：取消替换，恢复原文件名展示 */
function cancelReplace() {
  uploaded.value = null
  source.value = ''
  form.value.fileName = originalFileName.value
  form.value.objectKey = ''
  replacing.value = false
}

watch(
  () => form.value.name,
  () => {
    if (errors.value.name) {
      errors.value.name = ''
    }
  },
)
watch(
  () => form.value.category,
  () => {
    if (errors.value.category) {
      errors.value.category = ''
    }
  },
)

async function saveTemplate() {
  if (saving.value || uploading.value) {
    return
  }
  errors.value = {}
  const name = form.value.name.trim()
  const isEdit = !!form.value.id
  if (!name) {
    errors.value.name = '请填写模板名称'
    return
  }
  if (!form.value.category) {
    errors.value.category = '请选择所属分类'
    return
  }
  if (!isEdit && !uploaded.value) {
    errors.value.file = '请先选择要上传的 Word 模板文件'
    return
  }

  saving.value = true
  try {
    if (isEdit) {
      const fileChanged = !!uploaded.value
      await docStudioApi.updateTemplate(form.value.id!, {
        name,
        category: form.value.category,
        description: form.value.description.trim(),
        ...(fileChanged ? { object_key: uploaded.value!.objectKey } : {}),
      })
      if (fileChanged) {
        try {
          const detail = await docStudioApi.template(form.value.id!)
          await docStudioApi.submitTemplateCompile(form.value.id!, {
            overrides: editableTemplateFields(detail).map(({ key, label, policy, hint }) => ({ key, label, policy, hint })),
          })
          message.info('模板已更新并提交重新编制；通过自动验收后即可继续用于生成文档')
        }
        catch (compileError: any) {
          message.warning(`模板文件已替换，但重新编制提交未完成：${compileError?.message || '请求失败'}。可稍后在列表中重试编制。`)
        }
      }
      else {
        message.success('模板已更新')
      }
      emit('saved')
      emit('close')
      return
    }
    const registered = await docStudioApi.createTemplate({
      object_key: uploaded.value!.objectKey,
      name,
      category: form.value.category,
      description: form.value.description.trim() || undefined,
    })
    try {
      const detail = await docStudioApi.template(registered.id)
      await docStudioApi.submitTemplateCompile(registered.id, {
        overrides: editableTemplateFields(detail).map(({ key, label, policy, hint }) => ({ key, label, policy, hint })),
      })
      message.info('模板已保存并提交自动编制；编制进度与结果可在模板列表查看')
    }
    catch (compileError: any) {
      message.warning(`模板已保存，但编制提交未完成：${compileError?.message || '请求失败'}。可稍后在列表中点「编制模板」重试。`)
    }
    emit('saved')
    emit('close')
  }
  catch (e: any) {
    errors.value.form = e?.message || '模板保存失败'
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <ConsoleDialog
    :open="open"
    :title="title"
    :width="800"
    :mask-closable="false"
    @close="!saving && closeDialog()"
  >
    <section class="dt-form-section">
      <h3><span>01</span>上传模板文件 <b>*</b></h3>
      <div v-if="!form.fileName || replacing" class="dt-source-grid">
        <div class="dt-source-panel">
          <h4>本地文件</h4>
          <Upload.Dragger
            :before-upload="beforeUpload"
            :show-upload-list="false"
            :multiple="false"
            accept=".docx"
          >
            <p class="ant-upload-drag-icon">
              <UploadOutlined />
            </p>
            <p class="ant-upload-text">
              {{ replacing ? '选择新的 Word 模板文件' : '将 Word 模板拖到这里，或点击选择文件' }}
            </p>
            <p class="dt-upload-hint">
              支持 .docx，最大 30 MB
            </p>
          </Upload.Dragger>
        </div>
        <div class="dt-source-panel">
          <h4>文件中心</h4>
          <FileCenterPicker :disabled="saving || uploading" @pick="onPickFileCenter" />
        </div>
      </div>
      <div v-if="form.fileName" class="dt-file-card" style="margin-top:10px;">
        <div class="dt-file-card-head">
          <div>
            <strong>{{ form.fileName }}</strong>
            <small v-if="uploading">解析中…</small>
            <small v-else-if="source === 'filecenter'">来自文件中心</small>
            <small v-else-if="form.id && !uploaded">沿用原模板文件</small>
          </div>
          <span v-if="form.id" class="dt-file-card-actions">
            <Button v-if="replacing" type="link" size="small" :disabled="saving || uploading" @click="cancelReplace">
              取消替换
            </Button>
            <Button v-else type="link" size="small" :disabled="saving || uploading" @click="startReplace">
              替换文件
            </Button>
          </span>
          <Button v-else type="link" size="small" danger :disabled="saving || uploading" @click="removeFile">
            移除
          </Button>
        </div>
        <p v-if="uploaded" class="dt-file-card-benefit">
          <Icon class="icon" icon="ant-design:check-circle-outlined" />
          原件已保存；字段、章节与表格契约将在 AI-TEMPLATE-COMPILE 工作流中编制并试渲染。
        </p>
      </div>
      <p v-if="errors.file" class="dt-field-error" role="alert" style="padding-top:6px;">
        {{ errors.file }}
      </p>
      <p class="dt-note">
        保存后生成新版本，已有任务保留原模板快照。
      </p>
    </section>

    <section class="dt-form-section">
      <h3><span>02</span>填写模板信息</h3>
      <div class="dt-fields">
        <div class="dt-field">
          <label>模板名称 <b>*</b></label>
          <Input v-model:value="form.name" :status="errors.name ? 'error' : undefined" :disabled="saving" :maxlength="50" placeholder="给模板起一个清晰的名字" />
          <p v-if="errors.name" class="dt-field-error" role="alert">
            {{ errors.name }}
          </p>
        </div>
        <div class="dt-field">
          <label>所属分类 <b>*</b></label>
          <Select v-model:value="form.category" :status="errors.category ? 'error' : undefined" :disabled="saving" placeholder="请选择分类">
            <Select.Option v-for="item in categories" :key="item.name" :value="item.name">
              {{ item.name }}
            </Select.Option>
          </Select>
          <p v-if="errors.category" class="dt-field-error" role="alert">
            {{ errors.category }}
          </p>
          <p v-if="!categories.length" class="dt-field-alert">
            请先关闭窗口，在「分类管理」中新增分类。
          </p>
        </div>
        <div class="dt-field dt-field-full">
          <label>用途说明</label>
          <Input.TextArea
            v-model:value="form.description"
            :rows="3"
            :disabled="saving"
            :maxlength="200"
            placeholder="适用于什么场景，建议准备哪些素材？"
          />
        </div>
      </div>
      <p v-if="errors.form" class="dt-field-error" role="alert">
        {{ errors.form }}
      </p>
      <p v-if="form.id" class="dt-note">
        {{ uploaded ? '替换原件后模板将重新编制并产生新版本（版本号 +1），已有文档保留原模板快照。' : '保存后更新模板信息（版本号不变），已有文档保留原模板快照。' }}
      </p>
    </section>

    <p v-if="!form.id" class="dt-note">
      保存后自动编制字段、试渲染并验收；只有编制通过的版本才可使用。
    </p>

    <template #footer>
      <div class="dt-dialog-footer">
        <Button :disabled="saving || uploading" @click="closeDialog">
          取消
        </Button>
        <Button type="primary" :loading="saving" :disabled="uploading" @click="saveTemplate">
          {{ form.id ? (uploaded ? '保存并重新编制' : '保存信息') : '保存并自动编制' }}
        </Button>
      </div>
    </template>
  </ConsoleDialog>
</template>

<style scoped>
.dt-form-section {
  margin-bottom: 24px;
}
.dt-form-section h3 {
  font-size: 16px;
  color: var(--ui-text);
  margin-bottom: 16px;
}
.dt-form-section h3 span {
  display: inline-block;
  width: 24px;
  height: 24px;
  line-height: 24px;
  text-align: center;
  border-radius: 50%;
  background: #eef2ff;
  color: var(--ui-accent);
  font-size: 12px;
  margin-right: 8px;
}
.dt-form-section h3 b {
  color: var(--ui-danger);
  font-size: 13px;
}
.dt-source-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  --dt-source-height: 220px;
}
.dt-source-panel {
  min-width: 0;
}
.dt-source-panel h4 {
  font-size: 13px;
  color: var(--ui-secondary);
  margin: 0 0 8px;
}
.dt-source-panel :deep(.ant-upload-drag) {
  height: var(--dt-source-height);
  box-sizing: border-box;
  padding: 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.dt-upload-hint {
  font-size: 12px;
  color: var(--ui-placeholder);
  margin: 0;
}
.dt-file-card {
  border: 1px solid #e1e7f0;
  border-radius: 8px;
  padding: 12px 16px;
}
.dt-file-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dt-file-card-head small {
  color: var(--ui-placeholder);
  font-size: 12px;
  margin-left: 8px;
}
.dt-file-card-actions {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
}
.dt-file-card-benefit {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px 0 0;
  color: var(--ui-success, #52c41a);
  font-size: 13px;
}
.dt-note {
  color: var(--ui-muted);
  font-size: 12px;
  margin: 8px 0 0;
}
.dt-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.dt-field {
  display: grid;
  gap: 6px;
  align-content: start;
}
.dt-field-full {
  grid-column: 1 / -1;
}
.dt-field label {
  font-size: 13px;
  color: var(--ui-secondary);
}
.dt-field label b {
  color: var(--ui-danger);
}
.dt-field-alert {
  color: var(--ui-danger);
  font-size: 12px;
  margin: 0;
}
/* antd 表单校验风格：错误显示在对应控件下方 */
.dt-field-error {
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 18px;
  margin: 0;
}
.dt-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
