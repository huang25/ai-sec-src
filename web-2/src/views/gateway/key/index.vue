<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue';
import type { Dayjs } from 'dayjs'
import type { GwKeyCreateDto, GwKeyItem } from '@/api/backend/api/gwKey'
import dayjs from 'dayjs'
import { message } from 'ant-design-vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Api from '@/api/'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { Icon } from '@/components/basic/icon'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import { useConversationLogNavigation } from '@/hooks/useConversationLogNavigation'
import { copyToClipboard } from '@/utils/clipboard'
import { resolveGatewayBaseUrl } from '@/utils/urlUtils'
import { keyStatusMeta } from './status'
import KeyDialog from './key-dialog.vue'

defineOptions({ name: 'GwKey' })

type KeyRow = GwKeyItem
type KeyDialogMode = 'create' | 'edit' | 'rotate'
type KeyMode = 'self' | 'admin'
const isDefaultKey = (record?: KeyRow | null) => !!record && (record.isDefault || record.name === '默认密钥')

const { canViewCallLogs: canViewSelfCallLogs, canViewOrganizationCallLogs, openCallLogs } = useConversationLogNavigation()
const canViewCallLogs = computed(() => mode.value === 'admin' ? canViewOrganizationCallLogs.value : canViewSelfCallLogs.value)
const userStore = useUserStore()
// 与后端 RbacGuard 一致：超管无需逐项分配按钮权限。
const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
const canViewSelf = computed(() => isSuperAdmin.value || hasPermission('key:view'))
const canManage = computed(() => isSuperAdmin.value || hasPermission('key:manage'))
const canCreate = computed(() => canViewSelf.value && (isSuperAdmin.value || hasPermission('key:create')))
const preferredMode = (): KeyMode | null => canViewSelf.value ? 'self' : canManage.value ? 'admin' : null
const mode = ref<KeyMode | null>(preferredMode())
const canAccessMode = (value: KeyMode | null) => value === 'self' ? canViewSelf.value : value === 'admin' && canManage.value
const keyword = ref('')
const statusFilter = ref('all')
const rows = ref<KeyRow[]>([])
const loading = ref(false)
const loadError = ref('')
const page = ref(1)
const pageSize = ref(10)
let listRequest = 0
let disposed = false
let connectionRequest = 0
let editorRequest = 0
let plainRequest = 0
const dialogError = ref('')
const actionSaving = ref(false)
const localErrorOptions = { showErrorMsg: false }

const loadKeys = async () => {
  if (!canAccessMode(mode.value)) {
    changeMode(preferredMode())
    return
  }
  const requestId = ++listRequest
  loading.value = true
  loadError.value = ''
  try {
    const result = mode.value === 'admin'
      ? await Api.gwKey.gwKeyAdminList(undefined, localErrorOptions)
      : await Api.gwKey.gwKeySelfList(localErrorOptions)
    if (requestId === listRequest && !disposed)
      rows.value = result?.items ?? []
  }
  catch (error: any) {
    if (requestId === listRequest && !disposed) {
      rows.value = []
      loadError.value = error?.message || '密钥列表加载失败，请重试'
    }
  }
  finally {
    if (requestId === listRequest && !disposed)
      loading.value = false
  }
}

const filteredRows = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  return rows.value.filter((item) => {
    const fields = mode.value === 'admin' ? [item.name, item.username, item.fingerprint] : [item.name, item.fingerprint]
    const matchesText = !text || fields
      .some(value => value?.toLowerCase().includes(text))
    return matchesText && (statusFilter.value === 'all' || item.status === statusFilter.value)
  })
})
const pageRows = computed(() => filteredRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const quotaYuan = (quota?: number | null) => quota == null ? '—' : (quota / 500000).toFixed(4)
const quotaPercent = (row: KeyRow) => row.quotaLimit
  ? Math.min(100, Math.max(0, (row.usedQuota ?? 0) / row.quotaLimit * 100))
  : 0
watch([keyword, statusFilter, pageSize], () => { page.value = 1 })

const reload = () => { page.value = 1; return loadKeys() }
const changeMode = (nextMode: KeyMode | null) => {
  if (nextMode !== null && !canAccessMode(nextMode)) return
  mode.value = nextMode
  ++listRequest
  ++connectionRequest
  ++editorRequest
  ++plainRequest
  keyword.value = ''
  statusFilter.value = 'all'
  rows.value = []
  loading.value = false
  loadError.value = ''
  detailVisible.value = false
  keyDialogVisible.value = false
  connectVisible.value = false
  plainVisible.value = false
  quotaVisible.value = false
  actionVisible.value = false
  detailTarget.value = null
  keyTarget.value = null
  quotaTarget.value = null
  actionTarget.value = null
  plainKey.value = ''
  plainBaseUrl.value = ''
  plainModels.value = []
  connectKey.value = ''
  connectBaseUrl.value = ''
  connectModels.value = []
  connectModel.value = ''
  dialogError.value = ''
  syncModelsError.value = ''
  if (nextMode !== null) reload()
}

const toggleStatus = async (record: KeyRow, enabled: boolean) => {
  try {
    if (mode.value === 'admin')
      await Api.gwKey.gwKeyAdminSetStatus({ id: record.id }, { enabled }, localErrorOptions)
    else
      await Api.gwKey.gwKeySetStatus({ id: record.id }, { enabled }, localErrorOptions)
    message.success(enabled ? '密钥已启用' : '密钥已停用')
    actionVisible.value = false
    detailVisible.value = false
    reload()
  }
  catch (error: any) {
    dialogError.value = error?.message || '操作失败'
  }
}

const revokeKey = async (record: KeyRow) => {
  try {
    if (mode.value === 'admin')
      await Api.gwKey.gwKeyAdminRevoke({ id: record.id }, localErrorOptions)
    else
      await Api.gwKey.gwKeyRevoke({ id: record.id }, localErrorOptions)
    message.success('密钥已撤销')
    actionVisible.value = false
    detailVisible.value = false
    reload()
  }
  catch (error: any) {
    dialogError.value = error?.message || '撤销失败'
  }
}

const modelOptions = ref<{ label: string, value: number }[]>([])
const loadingModels = ref(false)
const modelsReady = ref(false)
const modelsLoadError = ref('')

const loadModels = async () => {
  if (!canViewSelf.value) return
  loadingModels.value = true
  modelsLoadError.value = ''
  try {
    const result = await Api.gwGrant.gwGrantEffective({}, localErrorOptions)
    if (disposed || !canViewSelf.value) return
    modelOptions.value = (result?.items ?? [])
      .filter((item: any) => item.effective && item.modelId && item.displayName)
      .map((item: any) => ({ label: item.displayName, value: item.modelId }))
    if (!modelOptions.value.length)
      modelsLoadError.value = '当前没有有效授权模型，无法签发或编辑密钥'
    modelsReady.value = true
  }
  catch (error: any) {
    if (disposed || !canViewSelf.value) return
    modelOptions.value = []
    modelsLoadError.value = error?.message || '授权模型加载失败，请重试'
    modelsReady.value = false
  }
  finally {
    loadingModels.value = false
  }
}

const keyDialogVisible = ref(false)
const keyDialogMode = ref<KeyDialogMode>('create')
const keyDialogSaving = ref(false)
const keyNeverExpires = ref(false)
const keyTarget = ref<KeyRow | null>(null)
const editingDefault = computed(() => keyDialogMode.value !== 'create' && isDefaultKey(keyTarget.value))
const keyForm = ref<{
  name: string
  expires?: Dayjs
  modelIds: number[]
  allowIps: string
  unlimited: boolean
  yuan?: number
}>({ name: '', modelIds: [], allowIps: '', unlimited: false })
const expiryDate = computed({
  get: () => keyForm.value.expires?.format('YYYY-MM-DD') ?? '',
  set: (value: string) => { keyForm.value.expires = value ? dayjs(value).endOf('day') : undefined },
})
const today = dayjs().format('YYYY-MM-DD')
const formatTime = (value?: string | null, fallback = '暂无记录') => value ? new Date(value).toLocaleString() : fallback

const keyDialogTitle = computed(() => ({
  create: '创建 API Key',
  edit: '编辑 Key 限制',
  rotate: '换发 API Key',
}[keyDialogMode.value]))

const openKeyDialog = async (nextMode: KeyDialogMode, record?: KeyRow) => {
  if (mode.value !== 'self' || !canViewSelf.value) return
  if (nextMode === 'create' && !canCreate.value) return
  if (keyDialogSaving.value || syncingModels.value || (record && record.status === 'revoked')) return
  const request = ++editorRequest
  await loadModels()
  if (disposed || request !== editorRequest) return
  if (nextMode === 'create' && !canCreate.value) return
  if ((!modelsReady.value || !modelOptions.value.length) && !(nextMode === 'edit' && isDefaultKey(record))) {
    message.warning(modelsLoadError.value || '没有可用授权模型')
    return
  }

  keyFieldErrors.value = {}
  keyDialogMode.value = nextMode
  dialogError.value = ''
  keyTarget.value = record ?? null
  const selectedModelIds = record && !isDefaultKey(record)
    ? modelOptions.value
        .filter(option => (record.modelNames ?? []).includes(option.label))
        .map(option => option.value)
    : modelOptions.value.map(option => option.value)
  const rotatedName = record
    ? `${record.name.slice(0, 42)}-rotation-${record.id}`
    : ''
  keyForm.value = {
    name: isDefaultKey(record) ? record?.name ?? '' : nextMode === 'rotate' ? rotatedName : record?.name ?? '',
    expires: record?.expiredAt ? dayjs(record.expiredAt) : undefined,
    modelIds: selectedModelIds,
    allowIps: record?.allowIps ?? '',
    unlimited: record?.unlimited ?? false,
    yuan: record?.quotaLimit != null ? record.quotaLimit / 500000 : undefined,
  }
  keyNeverExpires.value = record ? !record.expiredAt : false
  detailVisible.value = false
  keyDialogVisible.value = true
}

const keyPayload = (): GwKeyCreateDto => ({
  name: keyForm.value.name.trim(),
  expires_at: keyNeverExpires.value ? undefined : keyForm.value.expires?.toISOString(),
  ...(editingDefault.value ? {} : { model_ids: [...keyForm.value.modelIds] }),
  allow_ips: keyForm.value.allowIps.trim(),
  unlimited: keyForm.value.unlimited,
  quota_limit: keyForm.value.unlimited ? undefined : Math.max(1, Math.round((keyForm.value.yuan ?? 0) * 500000)),
})

const plainVisible = ref(false)
const plainWasCreated = ref(true)
const plainKey = ref('')
const plainBaseUrl = ref('')
const plainModels = ref<string[]>([])
const connectVisible = ref(false)
const connectKey = ref('')
const connectBaseUrl = ref('')
const connectModels = ref<string[]>([])
const connectModel = ref('')
const connectFormat = ref<'python' | 'curl' | 'teleagent'>('python')

const connectSnippet = computed(() => {
  if (connectFormat.value === 'teleagent')
    return `服务类型：OpenAI 兼容\nBase URL：${connectBaseUrl.value}\nAPI Key：${connectKey.value}\n模型：${connectModel.value || connectModels.value[0] || ''}`
  const model = JSON.stringify(connectModel.value || connectModels.value[0] || '')
  if (connectFormat.value === 'curl') {
    const url = `${connectBaseUrl.value.replace(/\/$/, '')}/chat/completions`
    const payload = JSON.stringify({
      model: connectModel.value || connectModels.value[0] || '',
      messages: [{ role: 'user', content: 'Hello' }],
    })
    return `curl ${JSON.stringify(url)} -H "Authorization: Bearer ${connectKey.value}" -H "Content-Type: application/json" -d '${payload}'`
  }
  return `from openai import OpenAI\n\nclient = OpenAI(\n    api_key=${JSON.stringify(connectKey.value)},\n    base_url=${JSON.stringify(connectBaseUrl.value)},\n)\nresponse = client.chat.completions.create(\n    model=${model},\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(response.choices[0].message.content)`
})

const keyFieldErrors = ref<Record<string, string>>({})
const quotaFieldError = ref('')

const submitKeyDialog = async () => {
  keyFieldErrors.value = {}
  if (keyDialogSaving.value || mode.value !== 'self' || !canViewSelf.value) return
  if (keyDialogMode.value === 'create' && !canCreate.value) return
  const request = editorRequest
  dialogError.value = ''
  if ((!modelsReady.value || !keyForm.value.modelIds.length) && !(editingDefault.value && keyDialogMode.value === 'edit')) {
    keyFieldErrors.value.models = '请选择至少一个当前有效授权模型'
    return
  }
  if (!keyForm.value.name.trim()) {
    keyFieldErrors.value.name = '请填写用途名称'
    return
  }
  if (!keyForm.value.unlimited && (!Number.isFinite(keyForm.value.yuan) || !keyForm.value.yuan || keyForm.value.yuan < 0.0001)) {
    keyFieldErrors.value.yuan = '请输入大于 0 的额度上限'
    return
  }

  keyDialogSaving.value = true
  try {
    const payload = keyPayload()
    if (keyDialogMode.value === 'edit' && keyTarget.value) {
      await Api.gwKey.gwKeyUpdate(
        { id: keyTarget.value.id },
        { ...payload, expires_at: payload.expires_at ?? null },
        localErrorOptions,
      )
      if (disposed || request !== editorRequest) return
      message.success('密钥限制已更新')
    }
    else {
      const result = keyDialogMode.value === 'rotate' && keyTarget.value
        ? await Api.gwKey.gwKeyRotate({ id: keyTarget.value.id }, payload, localErrorOptions)
        : await Api.gwKey.gwKeyCreate(payload, localErrorOptions)
      if (disposed || request !== editorRequest) return
      plainKey.value = result.key
      plainWasCreated.value = true
      plainBaseUrl.value = resolveGatewayBaseUrl(result.base_url)
      plainModels.value = result.models ?? []
      plainVisible.value = true
      message.success(keyDialogMode.value === 'rotate' ? '密钥已换发，旧密钥已撤销' : '密钥创建成功')
    }
    keyDialogVisible.value = false
    reload()
  }
  catch (error: any) {
    if (disposed || request !== editorRequest) return
    if (String(error?.code) === '5009')
      keyFieldErrors.value.name = error?.message || '用途名称已存在，请换一个名称'
    else
      dialogError.value = error?.message || '密钥保存失败'
  }
  finally {
    keyDialogSaving.value = false
  }
}

const copyText = async (text: string, success = '已复制到剪贴板') => {
  try {
    await copyToClipboard(text)
    message.success(success)
  }
  catch {
    message.warning('复制失败，请手动选择复制')
  }
}

const copyPlain = async (record: KeyRow) => {
  const request = ++plainRequest
  try {
    const result = mode.value === 'admin'
      ? await Api.gwKey.gwKeyAdminPlain({ id: record.id }, localErrorOptions)
      : await Api.gwKey.gwKeyPlain({ id: record.id }, localErrorOptions)
    if (disposed || request !== plainRequest) return
    plainKey.value = result.key
    plainWasCreated.value = false
    plainBaseUrl.value = resolveGatewayBaseUrl(result.base_url)
    plainModels.value = record.modelNames ?? []
    detailVisible.value = false
    plainVisible.value = true
    await copyText(result.key, '完整密钥已复制')
  }
  catch (error: any) {
    if (!disposed && request === plainRequest)
      message.error(error?.message || '获取密钥失败')
  }
}

const openConnection = (record?: KeyRow) => {
  connectKey.value = plainKey.value
  connectBaseUrl.value = plainBaseUrl.value || resolveGatewayBaseUrl()
  connectModels.value = record?.modelNames ?? plainModels.value
  connectModel.value = connectModels.value[0] ?? ''
  connectFormat.value = 'curl'
  detailVisible.value = false
  plainVisible.value = false
  connectVisible.value = true
}

const fetchConnection = async (record: KeyRow) => {
  const request = ++connectionRequest
  try {
    const result = await Api.gwKey.gwKeyAccessInfo(localErrorOptions)
    if (disposed || request !== connectionRequest) return
    plainKey.value = '<YOUR_API_KEY>'
    plainBaseUrl.value = resolveGatewayBaseUrl(result.base_url)
    plainModels.value = record.modelNames ?? []
    openConnection(record)
  }
  catch (error: any) {
    message.error(error?.message || '读取接入配置失败')
  }
}

const detailVisible = ref(false)
const detailTarget = ref<KeyRow | null>(null)
const syncingModels = ref(false)
const syncModelsError = ref('')
const syncDefaultModels = async () => {
  const record = detailTarget.value
  if (!record || !isDefaultKey(record) || record.status === 'revoked' || syncingModels.value)
    return
  const requestMode = mode.value
  syncingModels.value = true
  syncModelsError.value = ''
  try {
    const updated = requestMode === 'admin'
      ? await Api.gwKey.gwKeyAdminSyncModels({ id: record.id }, localErrorOptions)
      : await Api.gwKey.gwKeySyncModels({ id: record.id }, localErrorOptions)
    if (disposed || mode.value !== requestMode)
      return
    if (detailTarget.value === record)
      detailTarget.value = { ...record, ...updated }
    rows.value = rows.value.map(row => row.id === record.id ? { ...row, ...updated } : row)
    if (updated.modelNames?.length)
      message.success('模型授权已同步；密钥值保持不变，启停、有效期及额度限制仍生效')
    else
      message.info('当前无有效授权模型，请联系管理员在“员工模型与额度”中授权')
  }
  catch (error: any) {
    if (!disposed && mode.value === requestMode && detailTarget.value === record)
      syncModelsError.value = error?.message || '授权模型同步失败，请重试'
  }
  finally {
    syncingModels.value = false
  }
}
const showDetails = (record: KeyRow) => {
  syncModelsError.value = ''
  dialogError.value = ''
  detailTarget.value = record
  detailVisible.value = true
}

const goToLogs = (record: KeyRow) => {
  return openCallLogs({
    token_name: isDefaultKey(record) ? 'sys-default' : record.name,
    platform_user_id: String(record.userId),
    scope: mode.value === 'admin' ? 'org' : 'self',
  })
}

const quotaVisible = ref(false)
const quotaSaving = ref(false)
const quotaTarget = ref<KeyRow | null>(null)
const quotaForm = ref<{ unlimited: boolean, yuan?: number }>({ unlimited: true })

const openQuota = (record: KeyRow) => {
  dialogError.value = ''
  quotaTarget.value = record
  quotaForm.value = {
    unlimited: record.unlimited,
    yuan: record.quotaLimit != null ? record.quotaLimit / 500000 : undefined,
  }
  detailVisible.value = false
  quotaFieldError.value = ''
  quotaVisible.value = true
}

const submitQuota = async () => {
  quotaFieldError.value = ''
  if (!quotaTarget.value || quotaSaving.value)
    return
  if (!quotaForm.value.unlimited && (!Number.isFinite(quotaForm.value.yuan) || !quotaForm.value.yuan || quotaForm.value.yuan < 0.0001)) {
    quotaFieldError.value = '请输入大于 0 的额度上限'
    return
  }
  quotaSaving.value = true
  dialogError.value = ''
  try {
    const body = quotaForm.value.unlimited
      ? {}
      : { quota_limit: Math.round(quotaForm.value.yuan! * 500000) }
    if (mode.value === 'admin')
      await Api.gwKey.gwKeyAdminSetQuota({ id: quotaTarget.value.id }, body, localErrorOptions)
    else
      await Api.gwKey.gwKeySetQuota({ id: quotaTarget.value.id }, body, localErrorOptions)
    message.success('额度已更新')
    detailVisible.value = false
    quotaVisible.value = false
    reload()
  }
  catch (error: any) {
    dialogError.value = error?.message || '额度更新失败'
  }
  finally {
    quotaSaving.value = false
  }
}

const actionVisible = ref(false)
const actionKind = ref<'status' | 'revoke'>('status')
const actionTarget = ref<KeyRow | null>(null)
const openAction = (kind: 'status' | 'revoke', record: KeyRow) => {
  actionKind.value = kind
  actionTarget.value = record
  dialogError.value = ''
  detailVisible.value = false
  actionVisible.value = true
}
const confirmAction = async () => {
  if (!actionTarget.value || actionSaving.value) return
  actionSaving.value = true
  dialogError.value = ''
  try {
    if (actionKind.value === 'revoke') await revokeKey(actionTarget.value)
    else await toggleStatus(actionTarget.value, actionTarget.value.status !== 'active')
  }
  finally { actionSaving.value = false }
}
watch(plainVisible, visible => { if (!visible) plainKey.value = '' })
watch(connectVisible, visible => { if (!visible) connectKey.value = '' })
watch(canCreate, allowed => {
  if (!allowed && keyDialogMode.value === 'create') {
    ++editorRequest
    keyDialogVisible.value = false
    keyDialogSaving.value = false
    plainVisible.value = false
    plainKey.value = ''
  }
}, { flush: 'sync' })
watch([canViewSelf, canManage], ([selfAllowed], [wasSelfAllowed]) => {
  if (!canAccessMode(mode.value)) changeMode(preferredMode())
  if (selfAllowed && !wasSelfAllowed) loadModels()
  if (!selfAllowed) {
    modelOptions.value = []
    modelsReady.value = false
    modelsLoadError.value = ''
  }
}, { flush: 'sync' })
onBeforeUnmount(() => { disposed = true; ++listRequest; ++connectionRequest; ++editorRequest; ++plainRequest; plainKey.value = ''; connectKey.value = '' })

onMounted(() => { loadModels(); loadKeys() })
</script>

<template>
  <section class="ay-panel resource-panel gateway-keys">
    <div class="ay-panel-inner">
      <div v-if="canViewSelf || canManage" class="tabs ay-tabs" role="tablist" aria-label="API Key 管理范围">
        <button v-if="canViewSelf" type="button" role="tab" :aria-selected="mode === 'self'" :class="{ active: mode === 'self' }" @click="changeMode('self')">我的 API Key</button>
        <button v-if="canManage" type="button" role="tab" :aria-selected="mode === 'admin'" :class="{ active: mode === 'admin' }" @click="changeMode('admin')">密钥管控</button>
      </div>
      <p v-if="mode === null" class="empty" role="status">暂无 API Key 访问权限，请联系管理员授权。</p>
      <template v-else>
      <div class="table-toolbar">
        <div class="filters">
          <ConsoleSearch class="search-input" v-model="keyword" :placeholder="mode === 'self' ? '搜索用途名称或密钥标识' : '搜索用途名称、用户名或密钥标识'" aria-label="搜索 API Key" />
          <ConsoleSelect
            v-model="statusFilter"
            aria-label="密钥状态筛选"
            :options="[{ label: '全部状态', value: 'all' }, { label: '使用中', value: 'active' }, { label: '已停用', value: 'disabled' }, { label: '已过期', value: 'expired' }, { label: '额度耗尽', value: 'exhausted' }, { label: '已撤销', value: 'revoked' }]"
          />
        </div>
        <div class="ay-actions">
          <button
            v-if="mode === 'self' && canCreate"
            type="button" class="ay-btn ay-btn-primary"
            :disabled="!modelsReady || !modelOptions.length"
            @click="openKeyDialog('create')"
          >
            <Icon class="icon" icon="ant-design:plus-outlined" />创建 API Key
          </button>
          <button v-if="modelsLoadError" type="button" class="ay-btn" :disabled="loadingModels" @click="loadModels">
            重试授权模型
          </button>
          <button type="button" class="ay-btn" :disabled="loading" @click="reload"><Icon class="icon" icon="ant-design:reload-outlined" />刷新</button>
        </div>
      </div>
      <a-alert v-if="loadError" type="error" show-icon :message="loadError" class="my-3" />
      <a-spin :spinning="loading">
        <div class="table-scroll">
          <table v-table-actions class="ay-table gateway-key-table">
            <thead>
              <tr>
                <th v-if="mode === 'admin'">所属用户</th><th>用途 / 脱敏标识</th><th>当前可用模型</th>
                <th>已用 / 上限（元）</th><th>有效期 / 创建时间</th><th>当前生效状态</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in pageRows" :key="record.id">
                <td v-if="mode === 'admin'"><strong>{{ record.username || `用户 #${record.userId}` }}</strong></td>
                <td><strong>{{ record.name }} <span v-if="isDefaultKey(record)" class="badge">默认</span></strong><small class="mono">{{ record.fingerprint }}</small></td>
                <td><small v-for="model in record.modelNames" :key="model">{{ model }}</small><span v-if="!record.modelNames?.length" class="muted">无有效授权模型</span></td>
                <td>
                  <span class="mono">{{ quotaYuan(record.usedQuota) }} / {{ record.unlimited ? '不限额度' : quotaYuan(record.quotaLimit) }}</span>
                  <div v-if="!record.unlimited" class="mini-progress"><i :style="{ width: `${quotaPercent(record)}%` }" /></div>
                  <small>共用账户额度</small>
                </td>
                <td>{{ record.expiredAt ? new Date(record.expiredAt).toLocaleString() : '长期（永不过期）' }}<small>创建：{{ new Date(record.createdAt).toLocaleString() }}</small></td>
                <td><span class="status" :class="{ disabled: record.status !== 'active' }"><i class="dot"></i>{{ keyStatusMeta[record.status]?.text || record.status }}</span><small v-if="record.convergedDisabled">授权收敛停用</small></td>
                <td>
                  <div class="review-row-actions">
                    <button v-if="mode === 'self' && record.status !== 'revoked'" type="button" class="ay-link" @click="fetchConnection(record)">接入配置</button>
                    <button type="button" class="ay-link" @click="showDetails(record)">{{ mode === 'self' ? '管理' : '详情 / 管控' }}</button>
                    <button v-if="canViewCallLogs" type="button" class="ay-link" @click="goToLogs(record)">调用日志</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!pageRows.length"><td :colspan="mode === 'admin' ? 7 : 6" class="empty">{{ loadError ? '列表加载失败，请点击刷新重试' : loading ? '正在加载密钥…' : '暂无符合条件的密钥' }}</td></tr>
            </tbody>
          </table>
        </div>
      </a-spin>
      <FrontPager :model-value="page" :size="pageSize" :total="filteredRows.length" label="API Key" @update:model-value="page = $event" @update:size="pageSize = $event" />
      </template>
    </div>

    <a-alert
      v-if="modelsLoadError"
      class="mt-3"
      type="warning"
      show-icon
      :message="modelsLoadError"
    />

    <KeyDialog v-model:open="keyDialogVisible" name="editor" :title="keyDialogTitle" :busy="keyDialogSaving">
      <form id="gateway-key-form" class="key-form" novalidate @submit.prevent="submitKeyDialog">

        <label>用途名称 <span class="required">*</span><ConsoleInput v-model="keyForm.name" maxlength="64" required placeholder="例如：研发助手" :disabled="keyDialogSaving || editingDefault" :aria-invalid="!!keyFieldErrors.name" @input="delete keyFieldErrors.name" /><small v-if="keyFieldErrors.name" class="console-field-error" role="alert">{{ keyFieldErrors.name }}</small></label>
        <div class="key-form-field key-model-options" role="group" aria-labelledby="key-models-label">
          <div id="key-models-label" class="key-field-title">可用模型 <span v-if="!editingDefault" class="required">*</span></div>
        <label v-for="model in modelOptions" :key="model.value" class="check-option"><input v-if="!editingDefault" v-model="keyForm.modelIds" type="checkbox" :value="model.value" :disabled="keyDialogSaving" /><input v-else type="checkbox" checked disabled /><span><strong>{{ model.label }}</strong><small>{{ editingDefault ? '自动跟随有效授权' : '当前有效授权模型' }}</small></span></label>
        <small v-if="keyFieldErrors.models" class="console-field-error" role="alert">{{ keyFieldErrors.models }}</small>
        </div>
        <div class="form-grid key-limit-grid">
          <div class="key-form-field">
            <label>使用额度上限（元）<ConsoleInput v-model.number="keyForm.yuan" type="number" :disabled="keyForm.unlimited || keyDialogSaving" min="0.0001" step="0.0001" :required="!keyForm.unlimited" aria-label="Key 额度上限" :aria-invalid="!!keyFieldErrors.yuan" @input="delete keyFieldErrors.yuan" /><small v-if="keyFieldErrors.yuan" class="console-field-error" role="alert">{{ keyFieldErrors.yuan }}</small></label>
            <label class="inline-check"><input v-model="keyForm.unlimited" type="checkbox" :disabled="keyDialogSaving" />不限额度 <ConsoleHelp>不为这把 Key 单独设置上限，仍受员工账户剩余额度约束。</ConsoleHelp> </label>
          </div>
          <div class="key-form-field">
            <label>到期日期（选填）<ConsoleDate v-model="expiryDate" :disabled="keyNeverExpires || keyDialogSaving" :min="today" placeholder="选择到期日期" aria-label="Key 到期日期" /></label>
            <label class="inline-check"><input v-model="keyNeverExpires" type="checkbox" :disabled="keyDialogSaving" />长期（永不过期） <ConsoleHelp>勾选长期或日期留空均表示永不过期；勾选长期会忽略之前选择的日期。</ConsoleHelp> </label>
          </div>
        </div>

        <label>IP 白名单（选填） <ConsoleHelp>留空表示不限制来源 IP；支持 IPv4、IPv6 及对应 CIDR 网段。</ConsoleHelp> <ConsoleInput multiline v-model="keyForm.allowIps" class="key-ip-whitelist" rows="3" :disabled="keyDialogSaving" aria-label="IP 白名单" placeholder="每行一个 IP 或 CIDR，例如 192.168.1.10、192.168.1.0/24、2001:db8::/32" /></label>


      </form>
      <template #footer>
<p v-if="dialogError" class="error console-dialog-error" role="alert">{{ dialogError }}</p>
        <button class="ay-btn" type="button" :disabled="keyDialogSaving" @click="keyDialogVisible = false">取消</button>
        <button class="ay-btn ay-btn-primary" type="submit" form="gateway-key-form" :disabled="keyDialogSaving || ((!modelsReady || !keyForm.modelIds.length) && !(editingDefault && keyDialogMode === 'edit'))">{{ keyDialogSaving ? '保存中…' : keyDialogMode === 'edit' ? '保存限制' : keyDialogMode === 'rotate' ? '创建新 Key 并撤销旧 Key' : '创建密钥' }}</button>
      </template>
    </KeyDialog>

    <KeyDialog v-model:open="detailVisible" name="detail" title="密钥详情与管理" wide :busy="syncingModels">
      <template v-if="detailTarget">
        <div class="detail-row key-detail-row"><span>用途 / 所属用户</span><strong>{{ detailTarget.name }} · {{ detailTarget.username || `用户 #${detailTarget.userId}` }}</strong></div>
        <div class="detail-row key-detail-row"><span>脱敏标识</span><code>{{ detailTarget.fingerprint }}</code></div>
        <div class="detail-row key-detail-row"><span>当前生效状态</span><strong>{{ keyStatusMeta[detailTarget.status]?.text ?? detailTarget.status }}</strong></div>
        <div class="detail-row key-detail-row"><span>绑定模型</span><span>{{ detailTarget.modelScope || detailTarget.modelNames?.join('、') || '无' }}</span></div>
        <div class="detail-row key-detail-row"><span>当前可用模型</span><span>{{ detailTarget.modelNames?.join('、') || '无' }}</span></div>
        <div class="detail-row key-detail-row"><span>已用 / 上限（元）</span><strong>{{ quotaYuan(detailTarget.usedQuota) }} / {{ detailTarget.unlimited ? '不设独立上限' : quotaYuan(detailTarget.quotaLimit) }}</strong></div>
        <div class="detail-row key-detail-row"><span>有效期</span><strong>{{ formatTime(detailTarget.expiredAt, '长期（永不过期）') }}</strong></div>
        <div class="detail-row key-detail-row"><span>创建时间</span><strong>{{ formatTime(detailTarget.createdAt, '历史未记录') }}</strong></div>
        <div class="detail-row key-detail-row"><span>最近使用</span><strong>{{ formatTime(detailTarget.lastUsedAt) }}</strong></div>
        <div class="detail-row key-detail-row"><span>IP 白名单</span><pre>{{ detailTarget.allowIps || '不限制来源 IP' }}</pre></div>



        <p v-if="syncModelsError" class="error" role="alert">{{ syncModelsError }}</p>

      </template>
      <template #footer>
        <template v-if="detailTarget && detailTarget.status !== 'revoked'">
          <button v-if="isDefaultKey(detailTarget)" class="ay-btn" type="button" :disabled="syncingModels" @click="syncDefaultModels">{{ syncingModels ? '同步中…' : '同步授权模型' }}</button>
          <button v-if="mode === 'self'" class="ay-btn" type="button" :disabled="syncingModels" @click="openKeyDialog('edit', detailTarget)">编辑限制</button>
          <button v-if="mode === 'self'" class="ay-btn" type="button" :disabled="syncingModels" @click="openKeyDialog('rotate', detailTarget)">换发</button>
          <button v-if="mode === 'self' && isDefaultKey(detailTarget)" class="ay-btn" type="button" :disabled="syncingModels" @click="copyPlain(detailTarget)">复制默认密钥</button>
          <button v-if="detailTarget.status === 'active' || detailTarget.status === 'disabled'" class="ay-btn" type="button" :disabled="syncingModels" @click="openAction('status', detailTarget)">{{ detailTarget.status === 'active' ? '停用' : '启用' }}</button>
          <button class="ay-btn" type="button" :disabled="syncingModels" @click="openQuota(detailTarget)">调整额度</button>
          <button v-if="!isDefaultKey(detailTarget)" class="ay-btn danger-text" type="button" @click="openAction('revoke', detailTarget)">撤销</button>
        </template>
        <button class="ay-btn" type="button" :disabled="syncingModels" @click="detailVisible = false">关闭</button>
      </template>
    </KeyDialog>

    <KeyDialog v-model:open="plainVisible" name="secret" :title="plainWasCreated ? '密钥创建成功' : '完整密钥'" :close-on-mask="false">
      <div class="success-circle"><Icon class="icon" icon="ant-design:check-outlined" /></div>
      <h3>请立即保存你的完整密钥</h3>
      <p>{{ plainWasCreated ? '完整值仅展示这一次，关闭后只能看到脱敏标识。' : '完整密钥属于敏感凭据，请妥善保管。' }}</p>
      <div class="secret-box key-secret-box"><code>{{ plainKey }}</code><button class="icon-button" type="button" aria-label="复制新密钥" @click="copyText(plainKey, '完整密钥已复制')"><Icon class="icon" icon="ant-design:copy-outlined" /></button></div>

      <template #footer><button class="ay-btn" type="button" @click="plainVisible = false">已保存，关闭</button><button class="ay-btn ay-btn-primary" type="button" @click="openConnection()">查看接入配置</button></template>
    </KeyDialog>

    <KeyDialog v-model:open="connectVisible" name="connection" title="接入配置" wide>

      <div class="detail-row key-detail-row"><span>企业服务地址</span><div class="copy-field key-copy-field"><code>{{ connectBaseUrl }}</code><button class="icon-button" type="button" aria-label="复制服务地址" @click="copyText(connectBaseUrl, 'Base URL 已复制')"><Icon class="icon" icon="ant-design:copy-outlined" /></button></div></div>
      <label>模型名称<ConsoleSelect v-model="connectModel" aria-label="接入模型名称" :options="connectModels.map(model => ({ label: model, value: model }))" /></label>
      <label>配置方式<ConsoleSelect v-model="connectFormat" aria-label="接入配置方式" :options="[{ label: 'cURL 请求示例', value: 'curl' }, { label: 'TeleAgent 配置', value: 'teleagent' }, { label: 'Python SDK 示例', value: 'python' }]" /></label>
      <div class="review-code"><pre>{{ connectSnippet }}</pre><button class="ay-btn ay-btn-small" type="button" @click="copyText(connectSnippet, '接入示例已复制')"><Icon class="icon" icon="ant-design:copy-outlined" />复制配置示例</button></div>

    </KeyDialog>

    <KeyDialog v-model:open="quotaVisible" name="quota" title="调整额度" :busy="quotaSaving">
      <form id="gateway-key-quota-form" class="key-form" novalidate @submit.prevent="submitQuota">

        <div v-if="quotaTarget" class="detail-row key-detail-row"><span>用途</span><strong>{{ quotaTarget.name }}</strong></div>
        <label class="inline-check"><input v-model="quotaForm.unlimited" type="checkbox" :disabled="quotaSaving" />不限额度</label>
        <label>使用额度上限（元） <ConsoleHelp>不限额度仅取消该 Key 上限，仍受员工账户余额约束。</ConsoleHelp> <ConsoleInput v-model.number="quotaForm.yuan" type="number" min="0.0001" step="0.0001" :required="!quotaForm.unlimited" :disabled="quotaForm.unlimited || quotaSaving" aria-label="调整 Key 额度上限" :aria-invalid="!!quotaFieldError" @input="quotaFieldError = ''" /><small v-if="quotaFieldError" class="console-field-error" role="alert">{{ quotaFieldError }}</small></label>


      </form>
      <template #footer>
<p v-if="dialogError" class="error console-dialog-error" role="alert">{{ dialogError }}</p><button class="ay-btn" type="button" :disabled="quotaSaving" @click="quotaVisible = false">取消</button><button class="ay-btn ay-btn-primary" type="submit" form="gateway-key-quota-form" :disabled="quotaSaving">{{ quotaSaving ? '保存中…' : '保存' }}</button></template>
    </KeyDialog>

    <KeyDialog v-model:open="actionVisible" name="action" :title="actionKind === 'revoke' ? '撤销 API Key' : '调整密钥状态'" :busy="actionSaving">
      <template v-if="actionTarget">
        <div v-if="actionKind === 'revoke'" class="warning-icon"><Icon class="icon" icon="ant-design:safety-certificate-outlined" /></div>
        <h3>{{ actionTarget.name }}</h3>
        <p>所属用户：{{ actionTarget.username || `用户 #${actionTarget.userId}` }}</p>
        <p>{{ actionKind === 'revoke' ? '撤销后该密钥无法恢复，后续调用将被拒绝。历史记录保留。' : actionTarget.status === 'active' ? '停用后，这把密钥将无法继续调用模型。可在此重新启用。' : '启用后，调用仍受用户模型授权、平台额度和 Key 限制约束。' }}</p>

      </template>
      <template #footer>
<p v-if="dialogError" class="error console-dialog-error" role="alert">{{ dialogError }}</p><button class="ay-btn" type="button" :disabled="actionSaving" @click="actionVisible = false">取消</button><button class="ay-btn ay-btn-primary" type="button" :disabled="actionSaving" @click="confirmAction">{{ actionSaving ? '处理中…' : actionKind === 'revoke' ? '确认撤销' : actionTarget?.status === 'active' ? '确认停用' : '确认启用' }}</button></template>
    </KeyDialog>
  </section>
</template>

<style scoped>
.gateway-key-table { min-width: 1050px; }
.gateway-key-table td { overflow-wrap: anywhere; white-space: normal; max-width: 250px; }
.key-form > .callout { margin-bottom: 18px; }
.key-form .check-option { display: flex; }
.key-detail-row > :last-child { min-width: 0; overflow-wrap: anywhere; text-align: right; }
.key-detail-row > span:first-child { flex-shrink: 0; }
.key-detail-row > pre { margin: 0; max-width: 65%; white-space: pre-wrap; font: 12px/1.9 Consolas, monospace; }
.key-copy-field { max-width: 68%; }
.key-copy-field code, .key-secret-box code { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.key-copy-field button, .key-secret-box button { flex-shrink: 0; }
.key-form input:disabled { background: #f4f6fa; color: var(--ay-muted); cursor: not-allowed; }
.key-form .inline-check { display: flex; align-items: center; gap: 9px; }
@media (max-width: 600px) {
  .key-detail-row { align-items: flex-start; gap: 12px; }
  .key-detail-row > span:first-child { max-width: 42%; }
  .key-copy-field { max-width: 58%; }
}
</style>
