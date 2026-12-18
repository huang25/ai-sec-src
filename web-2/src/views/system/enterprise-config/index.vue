<script setup lang="ts">
import type { UploadProps } from 'ant-design-vue'
import type { EnterpriseConfig, EnterpriseConfigScheme } from '@/api/backend/api/enterpriseConfig'
import { InboxOutlined } from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import { computed, onMounted, reactive, ref } from 'vue'
import Api from '@/api/'
import loginBackgroundLeft from '@/assets/login/background-left-v2.png'
import loginBackgroundRight from '@/assets/login/background-right-v2.png'
import { hasPermission } from '@/permission'
import { useEnterpriseConfigStore } from '@/store/modules/enterpriseConfig'
import { getLoginBackgroundUrl, getLogoSingleUrl, getPlatformLogoFullUrl } from '@/utils/brand'

defineOptions({
  name: 'SystemEnterpriseConfig',
})

type Mode = 'preview' | 'edit'
type SlotKey = 'platformLogoFull' | 'logoSingle' | 'loginBackground'

const DRAFT_ID = -1

const store = useEnterpriseConfigStore()
const canUpdate = computed(() => hasPermission('system:enterprise-config:update'))
const schemes = ref<EnterpriseConfigScheme[]>([])
const selectedId = ref<number | null>(null)
const mode = ref<Mode>('preview')
const saving = ref(false)
const applyingId = ref<number | null>(null)

const blankConfig = (): EnterpriseConfig => ({
  platformLogoFull: '',
  logoSingle: '',
  name: '',
  slogan: '',
  loginBackground: '',
})

const form = reactive<EnterpriseConfig>(blankConfig())
const schemeName = ref('')
let snapshot: { name: string, config: EnterpriseConfig } | null = null

const slots: Array<{
  key: SlotKey
  label: string
  tip: string
  ratio: number
  size: string
  accept: string
}> = [
  {
    key: 'platformLogoFull',
    label: '平台完整 logo',
    tip: '背景需透明，建议尺寸 400×84（比例 4.76:1），用于登录页左上角与页面顶部，等比缩放显示',
    ratio: 400 / 84,
    size: '400×84',
    accept: '.png,.svg',
  },
  {
    key: 'logoSingle',
    label: '单独 logo',
    tip: '背景需透明，建议尺寸 200×200（比例 1:1，含透明留白），用于登录卡片图标，等比缩放显示',
    ratio: 1,
    size: '200×200',
    accept: '.png,.svg',
  },
  {
    key: 'loginBackground',
    label: '登录页背景图',
    tip: '上传单张背景图，建议尺寸 2400×1200（比例 2:1），按比例等比铺满；留空则使用默认背景',
    ratio: 2,
    size: '2400×1200',
    accept: '.png,.jpg,.jpeg,.webp',
  },
]

const selected = computed(() => schemes.value.find(s => s.id === selectedId.value) ?? null)
const isDraft = computed(() => selectedId.value === DRAFT_ID)
const canEditSelected = computed(() => !!selected.value && !selected.value.isBuiltin && !isDraft.value)

const previewFull = computed(() => getPlatformLogoFullUrl(form.platformLogoFull))
const previewSingle = computed(() => getLogoSingleUrl(form.logoSingle))
const previewBackground = computed(() => getLoginBackgroundUrl(form.loginBackground))

function readImageRatio(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => resolve(img.naturalWidth / img.naturalHeight)
      img.onerror = () => resolve(null)
      img.src = String(reader.result)
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

async function uploadFor(key: SlotKey, file: File) {
  const slot = slots.find(s => s.key === key)!
  if (file.size / 1024 / 1024 > 6) {
    message.error('图片不能超过 6M')
    return
  }

  const ratio = await readImageRatio(file)
  if (ratio !== null && Math.abs(ratio - slot.ratio) / slot.ratio > 0.1) {
    const confirmed = await new Promise<boolean>((resolve) => {
      Modal.confirm({
        title: '图片比例与建议不一致',
        content: `${slot.label}建议尺寸 ${slot.size}（比例 ${slot.ratio.toFixed(2)}），当前图片比例 ${ratio.toFixed(2)}。继续上传可能出现留白或边缘裁切，是否继续？`,
        okText: '继续上传',
        cancelText: '重新选择',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      })
    })
    if (!confirmed)
      return
  }

  const { filename } = await Api.enterpriseConfig.enterpriseConfigAssetUpload(file)
  form[key] = filename
}

const makeUpload = (key: SlotKey, accept: string) => ({
  name: 'file',
  accept,
  showUploadList: false,
  customRequest: async (options: any) => {
    await uploadFor(key, options.file as File)
  },
}) as UploadProps

async function loadSchemes() {
  const list = await Api.enterpriseConfig.enterpriseConfigSchemeList()
  schemes.value = [...list].sort((a, b) => Number(b.isBuiltin) - Number(a.isBuiltin))
  const active = list.find(s => s.isActive) ?? list.find(s => s.isBuiltin) ?? list[0]
  if (active) {
    selectScheme(active)
  }
  else {
    selectedId.value = null
    mode.value = 'preview'
  }
}

function fillForm(scheme: EnterpriseConfigScheme | null) {
  schemeName.value = scheme?.name ?? ''
  Object.assign(form, blankConfig(), scheme?.config ?? {})
}

function selectScheme(scheme: EnterpriseConfigScheme) {
  selectedId.value = scheme.id
  fillForm(scheme)
  snapshot = null
  mode.value = 'preview'
}

function onSchemeClick(scheme: EnterpriseConfigScheme) {
  if (mode.value === 'edit') {
    message.warning('请先点击「不保存」或「保存方案」后再切换方案')
    return
  }
  selectScheme(scheme)
}

function editScheme() {
  if (!canEditSelected.value)
    return
  snapshot = { name: schemeName.value, config: { ...form } }
  mode.value = 'edit'
}

function cancelEdit() {
  if (isDraft.value) {
    schemes.value = schemes.value.filter(s => s.id !== DRAFT_ID)
    const fallback = schemes.value.find(s => s.isActive) ?? schemes.value.find(s => s.isBuiltin) ?? schemes.value[0]
    if (fallback) {
      selectScheme(fallback)
    }
    else {
      selectedId.value = null
      mode.value = 'preview'
      fillForm(null)
    }
    return
  }
  if (snapshot) {
    schemeName.value = snapshot.name
    Object.assign(form, blankConfig(), snapshot.config)
  }
  snapshot = null
  mode.value = 'preview'
}

function newScheme() {
  const draft: EnterpriseConfigScheme = {
    id: DRAFT_ID,
    name: '未命名',
    isActive: false,
    isBuiltin: false,
    config: blankConfig(),
    createdAt: '',
    updatedAt: '',
  }
  schemes.value.push(draft)
  selectedId.value = DRAFT_ID
  fillForm(null)
  schemeName.value = '未命名'
  snapshot = null
  mode.value = 'edit'
}

function validateForm(): boolean {
  if (!schemeName.value.trim()) {
    message.warning('请输入方案名称')
    return false
  }
  if (!form.name?.trim()) {
    message.warning('请输入企业名称')
    return false
  }
  if (!form.slogan?.trim()) {
    message.warning('请输入 Slogan')
    return false
  }
  if (!form.platformLogoFull?.trim()) {
    message.warning('请上传平台完整 logo')
    return false
  }
  if (!form.logoSingle?.trim()) {
    message.warning('请上传单独 logo')
    return false
  }
  return true
}

async function save() {
  if (!validateForm())
    return
  saving.value = true
  try {
    const body = { name: schemeName.value.trim(), config: { ...form } }
    if (isDraft.value) {
      const created = await Api.enterpriseConfig.enterpriseConfigSchemeCreate(body)
      schemes.value = schemes.value.map(s => (s.id === DRAFT_ID ? created : s))
      selectedId.value = created.id
    }
    else if (selectedId.value !== null) {
      await Api.enterpriseConfig.enterpriseConfigSchemeUpdate(selectedId.value, body)
      const target = schemes.value.find(s => s.id === selectedId.value)
      if (target) {
        target.name = body.name
        target.config = { ...form }
      }
    }
    snapshot = null
    mode.value = 'preview'
    const target = schemes.value.find(s => s.id === selectedId.value)
    if (target?.isActive)
      await store.load(true)
  }
  finally {
    saving.value = false
  }
}

async function apply(id: number) {
  applyingId.value = id
  try {
    await Api.enterpriseConfig.enterpriseConfigSchemeApply(id)
    schemes.value.forEach((s) => {
      s.isActive = s.id === id
    })
    await store.load(true)
  }
  finally {
    applyingId.value = null
  }
}

async function remove(id: number) {
  Modal.confirm({
    title: '删除方案',
    content: '确定删除该方案吗？删除后不可恢复。',
    okText: '删除',
    cancelText: '取消',
    async onOk() {
      await Api.enterpriseConfig.enterpriseConfigSchemeDelete(id)
      schemes.value = schemes.value.filter(s => s.id !== id)
      if (selectedId.value === id) {
        const fallback = schemes.value.find(s => s.isActive) ?? schemes.value.find(s => s.isBuiltin) ?? schemes.value[0]
        if (fallback) {
          selectScheme(fallback)
        }
        else {
          selectedId.value = null
          mode.value = 'preview'
          fillForm(null)
        }
      }
      await store.load(true)
    },
  })
}

onMounted(loadSchemes)
</script>

<template>
  <div class="enterprise-config">
    <a-card :bordered="false">
      <a-row :gutter="24">
        <a-col :span="6">
          <p class="section-title">
            配置方案
          </p>
          <a-list :data-source="schemes" size="small" bordered>
            <template #renderItem="{ item }">
              <a-list-item
                :class="{ 'is-active': item.id === selectedId, 'is-current': item.isActive, 'is-locked': mode === 'edit' }"
                @click="onSchemeClick(item)"
              >
                <a-list-item-meta>
                  <template #title>
                    <span>{{ item.name }}</span>
                    <a-tag v-if="item.isBuiltin" color="blue" class="tag">默认品牌</a-tag>
                    <a-tag v-if="item.isActive" color="green" class="tag">当前生效</a-tag>
                  </template>
                </a-list-item-meta>
              </a-list-item>
            </template>
          </a-list>
          <a-button v-if="canUpdate" block style="margin-top: 12px" :disabled="mode === 'edit'" @click="newScheme">
            + 新建方案
          </a-button>
        </a-col>
        <a-col :span="18">
          <template v-if="mode === 'preview' && selected">
            <div class="preview-panel">
              <p class="field"><span class="label">方案名称：</span>{{ selected.name }}</p>
              <p class="field"><span class="label">企业名称：</span>{{ selected.config.name || '（默认）' }}</p>
              <p class="field"><span class="label">Slogan：</span>{{ selected.config.slogan || '（默认）' }}</p>
              <a-divider orientation="left">
                图片资源
              </a-divider>
              <a-row :gutter="24">
                <a-col v-for="slot in slots" :key="slot.key" :span="8">
                  <p class="preview-label">{{ slot.label }}</p>
                  <div class="preview-box">
                    <img v-if="slot.key === 'platformLogoFull'" :src="previewFull" alt="平台完整 logo 预览">
                    <img v-else-if="slot.key === 'logoSingle'" :src="previewSingle" alt="单独 logo 预览">
                    <img v-else-if="previewBackground" :src="previewBackground" alt="登录页背景预览">
                    <div v-else class="preview-default-background">
                      <img :src="loginBackgroundLeft" alt="默认背景左">
                      <img :src="loginBackgroundRight" alt="默认背景右">
                    </div>
                  </div>
                </a-col>
              </a-row>
            </div>
            <div class="actions">
              <a-button
                v-if="canUpdate"
                type="primary"
                :loading="applyingId === selected.id"
                :disabled="selected.isActive"
                @click="apply(selected.id)"
              >
                应用
              </a-button>
              <a-button v-if="canEditSelected && canUpdate" @click="editScheme">编辑</a-button>
              <a-button v-if="canEditSelected && canUpdate" danger @click="remove(selected.id)">删除</a-button>
            </div>
          </template>

          <template v-else-if="mode === 'edit'">
            <a-form layout="vertical">
              <a-form-item label="方案名称">
                <a-input v-model:value="schemeName" placeholder="例如：默认方案 / 活动方案" :maxlength="50" />
              </a-form-item>
              <a-row :gutter="24">
                <a-col :span="12">
                  <a-form-item label="企业名称">
                    <a-input v-model:value="form.name" placeholder="例如：企业 AI 安全管理平台" :maxlength="100" />
                  </a-form-item>
                  <a-form-item label="Slogan">
                    <a-input v-model:value="form.slogan" placeholder="例如：让 AI 连接有序，让安全管理有度" :maxlength="200" />
                  </a-form-item>
                </a-col>
              </a-row>

              <a-divider orientation="left" class="asset-divider">
                图片资源
              </a-divider>

              <a-row :gutter="24">
                <a-col v-for="slot in slots" :key="slot.key" :span="8">
                  <a-form-item :label="slot.label">
                    <a-upload v-bind="makeUpload(slot.key, slot.accept)">
                      <a-button block>
                        <InboxOutlined /> 上传{{ slot.label }}
                      </a-button>
                    </a-upload>
                    <p class="slot-tip">{{ slot.tip }}</p>
                    <div v-if="form[slot.key]" class="preview-box">
                      <img
                        v-if="slot.key === 'platformLogoFull'"
                        :src="previewFull"
                        alt="平台完整 logo 预览"
                      >
                      <img
                        v-else-if="slot.key === 'logoSingle'"
                        :src="previewSingle"
                        alt="单独 logo 预览"
                      >
                      <img v-else :src="previewBackground" alt="登录页背景预览">
                    </div>
                  </a-form-item>
                </a-col>
              </a-row>

              <div class="actions">
                <a-button :loading="saving" @click="cancelEdit">不保存</a-button>
                <a-button type="primary" :loading="saving" @click="save">保存方案</a-button>
              </div>
            </a-form>
          </template>

          <div v-else class="preview-panel">
            <p class="field">请选择左侧方案，或新建方案。</p>
          </div>
        </a-col>
      </a-row>
    </a-card>
  </div>
</template>

<style scoped>
.enterprise-config {
  padding: 8px;
}
.section-title {
  font-weight: 600;
  margin-bottom: 12px;
}
:deep(.ant-list-item) {
  cursor: pointer;
}
:deep(.ant-list-item.is-locked) {
  cursor: not-allowed;
}
.is-active {
  background: #f0f5ff;
}
.is-current {
  border-left: 3px solid #1677ff;
}
.tag {
  margin-left: 8px;
}
.preview-panel {
  padding: 4px 0 16px;
}
.field {
  margin: 0 0 12px;
  color: #1a1a1a;
}
.field .label {
  color: #666;
}
.preview-label {
  font-weight: 600;
  margin-bottom: 8px;
}
.asset-divider {
  text-align: left;
}
.slot-tip {
  color: #888;
  font-size: 12px;
  margin: 6px 0;
}
.preview-box {
  height: 120px;
  border: 1px dashed #ddd;
  border-radius: 6px;
  background: #fafafa;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.preview-box img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.preview-default-background {
  display: flex;
  width: 100%;
  height: 100%;
}
.preview-default-background img {
  width: 50%;
  height: 100%;
  max-width: 50%;
  object-fit: cover;
}
.actions {
  display: flex;
  gap: 12px;
  margin-top: 20px;
}
</style>
