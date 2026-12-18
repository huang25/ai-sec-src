<script lang="ts" setup>
import type { FileConfigEntity, UpdateFileConfigPayload } from '@/api/backend/api/systemFileConfig'
import { message } from 'ant-design-vue'
import { onMounted, reactive, ref } from 'vue'
import Api from '@/api/'

defineOptions({
  name: 'SystemFileConfig',
})

interface ConfigForm {
  pathPrefix: string
  accessDomain: string
  accessPort: number | null
  storageRoot: string
  publicBaseUrl: string
  cdnBaseUrl: string
}

const loading = ref(false)
const saving = ref(false)
const previewLoading = ref(false)
const previewKey = ref('netdisk/')
const previewUrl = ref('')

const form = reactive<ConfigForm>({
  pathPrefix: '/files',
  accessDomain: '',
  accessPort: null,
  storageRoot: 'ai-sec',
  publicBaseUrl: '',
  cdnBaseUrl: '',
})

function fillForm(config: FileConfigEntity) {
  Object.assign(form, {
    pathPrefix: config.pathPrefix,
    accessDomain: config.accessDomain || '',
    accessPort: config.accessPort,
    storageRoot: config.storageRoot,
    publicBaseUrl: config.publicBaseUrl || '',
    cdnBaseUrl: config.cdnBaseUrl || '',
  } satisfies ConfigForm)
}

function toPayload(): UpdateFileConfigPayload {
  return {
    pathPrefix: form.pathPrefix,
    accessDomain: form.accessDomain.trim() || null,
    accessPort: form.accessPort,
    storageRoot: form.storageRoot,
    publicBaseUrl: form.publicBaseUrl.trim() || null,
    cdnBaseUrl: form.cdnBaseUrl.trim() || null,
  }
}

async function load() {
  loading.value = true
  try {
    const config = await Api.systemFileConfig.fileConfigGet()
    fillForm(config)
    await refreshPreview()
  }
  finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    await Api.systemFileConfig.fileConfigUpdate(toPayload())
    await load()
    message.success('文件配置已保存并生效')
  }
  finally {
    saving.value = false
  }
}

async function refreshPreview() {
  previewLoading.value = true
  try {
    const result = await Api.systemFileConfig.fileConfigPreviewUrl({
      key: previewKey.value || 'netdisk/',
    })
    previewUrl.value = result?.url || ''
  }
  finally {
    previewLoading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="file-config-page">
    <a-spin :spinning="loading">
      <a-form :model="form" layout="vertical" class="config-form">
        <a-card title="对外访问地址" size="small" class="config-card">
          <template #extra>
            <span class="card-hint">地址 = 域名 + 端口 + path 前缀 + 存储根 + 对象 key；实际访问会签发 1 天有效签名</span>
          </template>
          <a-row :gutter="16">
            <a-col :xs="24" :md="8">
              <a-form-item label="path 前缀">
                <a-input v-model:value="form.pathPrefix" placeholder="/files" />
                <span class="field-hint">nginx 按该前缀转发到对象存储，如 /files</span>
              </a-form-item>
            </a-col>
            <a-col :xs="24" :md="8">
              <a-form-item label="文件访问域名">
                <a-input v-model:value="form.accessDomain" placeholder="aisec.csjzcc.top" allow-clear />
                <span class="field-hint">只填 host[:port]，路径请放在 path 前缀</span>
              </a-form-item>
            </a-col>
            <a-col :xs="24" :md="8">
              <a-form-item label="文件访问端口">
                <a-input-number v-model:value="form.accessPort" :min="1" :max="65535" class="full-width" placeholder="8090" />
              </a-form-item>
            </a-col>
            <a-col :xs="24" :md="8">
              <a-form-item label="存储根路径">
                <a-input v-model:value="form.storageRoot" placeholder="ai-sec" />
                <span class="field-hint">对象存储桶名，拼接在 path 前缀之后</span>
              </a-form-item>
            </a-col>
            <a-col :xs="24" :md="8">
              <a-form-item label="对外访问基础 URL">
                <a-input v-model:value="form.publicBaseUrl" placeholder="http://aisec.csjzcc.top:8090/files/ai-sec" allow-clear />
                <span class="field-hint">填写后直接作为完整前缀，忽略上面的域名/端口/前缀/存储根</span>
              </a-form-item>
            </a-col>
            <a-col :xs="24" :md="8">
              <a-form-item label="CDN 加速地址">
                <a-input v-model:value="form.cdnBaseUrl" placeholder="https://cdn.example.com/files/ai-sec" allow-clear />
                <span class="field-hint">预签名地址不走 CDN，当前仅保留配置，暂不生效</span>
              </a-form-item>
            </a-col>
          </a-row>

          <a-alert type="info" show-icon class="preview-alert">
            <template #message>
              路径拼接预览（实际访问返回带签名的临时地址）
            </template>
            <template #description>
              <div class="preview-row">
                <a-input v-model:value="previewKey" placeholder="netdisk/" class="preview-key" />
                <a-button size="small" :loading="previewLoading" @click="refreshPreview">
                  生成预览
                </a-button>
              </div>
              <div class="preview-url">
                {{ previewUrl || '尚未配置访问域名或基础 URL，将回退到预签名地址' }}
              </div>
            </template>
          </a-alert>
        </a-card>
      </a-form>

      <div class="config-actions">
        <span class="save-hint">保存后立即生效；访问时签发 1 天有效签名地址</span>
        <a-space>
          <a-button :disabled="saving" @click="load">
            重置
          </a-button>
          <a-button
            type="primary"
            :loading="saving"
            :disabled="!$auth('system:file-config:update')"
            @click="save"
          >
            保存配置
          </a-button>
        </a-space>
      </div>
    </a-spin>
  </div>
</template>

<style lang="less" scoped>
.file-config-page {
  padding: 4px 0 72px;
}

.config-card {
  margin-bottom: 16px;
}

.card-hint {
  color: var(--ay-muted, #8c8c8c);
  font-size: 12px;
}

.field-hint {
  display: block;
  margin-top: 4px;
  color: var(--ay-muted, #8c8c8c);
  font-size: 12px;
  line-height: 1.5;
}

.full-width {
  width: 100%;
}

.preview-alert {
  margin-top: 4px;
}

.preview-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}

.preview-key {
  max-width: 320px;
}

.preview-url {
  word-break: break-all;
  font-family: var(--ay-font-mono, monospace);
  font-size: 12px;
}

.config-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--ay-surface, #fff);
  border-top: 1px solid var(--ay-border, #f0f0f0);
}

.save-hint {
  color: var(--ay-muted, #8c8c8c);
  font-size: 12px;
}
</style>
