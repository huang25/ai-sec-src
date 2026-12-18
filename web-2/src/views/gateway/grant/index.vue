<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
import type { Dayjs } from 'dayjs'
import type { GrantRow } from './columns'
import { message } from 'ant-design-vue'
import dayjs from 'dayjs'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Api from '@/api/'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { Icon } from '@/components/basic/icon'
import { useGatewayPermissions } from '@/hooks/useGatewayPermissions'

defineOptions({ name: 'GwGrant' })
const { can } = useGatewayPermissions()
const canView = computed(() => can('grant:view'))
const canManage = computed(() => canView.value && can('grant:manage'))

const rows = ref<GrantRow[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const loading = ref(false)
const loadError = ref('')
const filters = ref({ subjectType: '', subjectId: '', modelId: '', scope: 'active' })
let listRequest = 0
let disposed = false
const formatTime = (value: string | null) => value ? new Date(value).toLocaleString() : '长期有效'
const statusLabels: Record<string, string> = { active: '有效', expired: '已过期', revoked: '已撤销' }
const statusLabel = (value: string) => statusLabels[value] || value

/**
 * 循环分页拉全量（后端 PagerDto 限制 pageSize ≤ 100，超出会 422）
 * 每页 100、最多 10 页（对授权配置场景足够；超过时截断）
 */
const fetchAll = async (
  fetcher: (page: number, pageSize: number) => Promise<{ items?: any[], total?: number }>,
  maxPages = 10,
) => {
  const all: any[] = []
  for (let p = 1; p <= maxPages; p++) {
    const r = await fetcher(p, 100)
    const items = r?.items ?? []
    all.push(...items)
    if (!items.length || all.length >= (r?.total ?? 0)) { break }
  }
  return all
}

/** M9 授权台账数据源 */
const loadGrants = async () => {
  if (!canView.value) return
  const request = ++listRequest
  loading.value = true
  loadError.value = ''
  try {
    for (const id of [filters.value.subjectId, filters.value.modelId]) {
      if (id && (!/^\d+$/.test(id) || Number(id) < 1)) throw new Error('请输入有效的对象 ID 和模型 ID')
    }
    const result = await Api.gwGrant.gwGrantList({
      page: page.value, pageSize: pageSize.value,
      subject_type: filters.value.subjectType as API.GwGrantSubjectType || undefined,
      subject_id: filters.value.subjectId ? Number(filters.value.subjectId) : undefined,
      model_id: filters.value.modelId ? Number(filters.value.modelId) : undefined,
      active_only: filters.value.scope === 'active',
    })
    if (request !== listRequest || disposed) return
    rows.value = result.items ?? []
    total.value = result.total ?? 0
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > lastPage) page.value = lastPage
  }
  catch (error: any) {
    if (request !== listRequest || disposed) return
    rows.value = []
    total.value = 0
    loadError.value = error?.message || '授权台账加载失败，请重试'
  }
  finally {
    if (request === listRequest && !disposed) loading.value = false
  }
}
watch(page, loadGrants)
watch([filters, pageSize], () => { if (page.value !== 1) page.value = 1; else void loadGrants() }, { deep: true })
onBeforeUnmount(() => { disposed = true; ++listRequest })

// ---------- 模型下拉数据（配置授权用） ----------
const modelOptions = ref<{ label: string, value: number }[]>([])

const loadModels = async () => {
  if (!canManage.value) return false
  try {
    const { items } = await Api.gwGrant.gwGrantModels()
    if (!canManage.value || disposed) return false
    modelOptions.value = (items ?? []).map(m => ({
      label: m.status === 'enabled' ? `${m.displayName} (#${m.id})` : `${m.displayName} (#${m.id} · ${m.status})`,
      value: m.id,
    }))
    return true
  }
  catch {
    modelOptions.value = []
    return false
  }
}

onMounted(() => { void loadModels(); void loadGrants() })

// ---------- 配置授权（M7 全量替换） ----------
interface GrantItemRow { key: number, model_id?: number, expires?: Dayjs, note?: string }

const configVisible = ref(false)
const loadingCurrent = ref(false)
const currentLoadFailed = ref(false)
const missingGrantCount = ref(0)
const saving = ref(false)
const seed = ref(0)

const subjectTypeOptions = [
  { label: '用户', value: 'USER' },
  { label: '角色', value: 'ROLE' },
]

const configForm = ref({
  subject_type: 'USER' as API.GwGrantSubjectType,
  subject_id: undefined as number | undefined,
  items: [] as GrantItemRow[],
})

const itemColumns = [
  { title: '模型', dataIndex: 'model_id', width: 280 },
  { title: '过期时间', dataIndex: 'expires', width: 200 },
  { title: '备注', dataIndex: 'note' },
  { title: '', dataIndex: 'ACTION', width: 60 },
]

const configTitle = ref('配置授权')

const openConfig = () => {
  if (!canManage.value) return
  seed.value = 0
  currentLoadFailed.value = false
  missingGrantCount.value = 0
  configForm.value = {
    subject_type: 'USER',
    subject_id: undefined,
    items: [{ key: ++seed.value }],
  }
  configTitle.value = '配置授权（全量替换）'
  configVisible.value = true
}

const addItem = () => {
  configForm.value.items.push({ key: ++seed.value })
}

const removeItem = (index: number) => {
  configForm.value.items.splice(index, 1)
}

/** 加载该对象当前授权集（含已过期，不含已撤销——撤销的不会自动恢复） */
const loadCurrent = async () => {
  if (!canManage.value || loadingCurrent.value || saving.value) return
  if (!configForm.value.subject_id) {
    message.warning('请先输入对象 ID')
    return
  }
  loadingCurrent.value = true
  currentLoadFailed.value = true
  missingGrantCount.value = 0
  try {
    if (!await loadModels()) throw new Error('读取可授权模型失败，请重试')
    const rows = await fetchAll((p, ps) =>
      Api.gwGrant.gwGrantList({
        subject_type: configForm.value.subject_type,
        subject_id: configForm.value.subject_id!,
        active_only: false,
        page: p,
        pageSize: ps,
      }))
    const availableIds = new Set(modelOptions.value.map(model => model.value))
    const current = (rows as GrantRow[]).filter(g => g.status !== 'revoked')
    const active = current.filter(g => availableIds.has(g.modelId))
    missingGrantCount.value = current.length - active.length
    configForm.value.items = active.map((g: GrantRow) => ({
      key: ++seed.value,
      model_id: g.modelId,
      note: g.note ?? undefined,
      expires: g.expiresAt ? dayjs(g.expiresAt) : undefined,
    }))
    currentLoadFailed.value = false
    if (!active.length) { message.info('该对象暂无授权记录，可从空列表开始配置') }
  }
  catch (error: any) {
    message.error(error?.message || '读取当前授权失败，请重试')
  }
  finally {
    loadingCurrent.value = false
  }
}

const saveConfig = async () => {
  if (!canManage.value) return
  if (loadingCurrent.value || saving.value || currentLoadFailed.value) return
  const { subject_type, subject_id, items } = configForm.value
  if (!subject_id) {
    message.warning('请输入对象 ID')
    return
  }
  const blank = items.filter(i => !i.model_id)
  if (blank.length) {
    message.warning(`有 ${blank.length} 行未选择模型，请删除或补选`)
    return
  }
  const ids = items.map(i => i.model_id!)
  if (new Set(ids).size !== ids.length) {
    message.warning('授权列表存在重复模型')
    return
  }
  saving.value = true
  try {
    const res = await Api.gwGrant.gwGrantReplace({
      subject_type,
      subject_id,
      items: items.map(i => ({
        model_id: i.model_id!,
        note: i.note || undefined,
        expires_at: i.expires ? i.expires.toISOString() : undefined,
      })),
    })
    message.success(`已保存：授予 ${res?.granted ?? 0} 项，撤销 ${res?.revoked ?? 0} 项`)
    configVisible.value = false
    void loadGrants()
  }
  finally {
    saving.value = false
  }
}

/**
 * ---------- M8 单条撤销 ----------
 */
const revokeVisible = ref(false)
const revokeTarget = ref<GrantRow>()
const revoking = ref(false)
const revokeGrant = (record: GrantRow) => {
  if (!canManage.value) return
  revokeTarget.value = record
  revokeVisible.value = true
}
const confirmRevoke = async () => {
  if (!canManage.value) return
  if (!revokeTarget.value || revoking.value) return
  revoking.value = true
  try {
    await Api.gwGrant.gwGrantRevoke({ id: revokeTarget.value.id }, { reason: '授权管理页面操作撤销' })
    message.success('已撤销')
    revokeVisible.value = false
    void loadGrants()
  }
  finally { revoking.value = false }
}

// ---------- M10 用户有效授权集 ----------
watch([canView, canManage], () => {
  if (!canManage.value) { configVisible.value = false; revokeVisible.value = false; modelOptions.value = []; }
  if (!canView.value) { ++listRequest; rows.value = []; total.value = 0; effVisible.value = false; effItems.value = []; }
}, { flush: 'sync' })

const effVisible = ref(false)
const effUserId = ref<number>()
const effItems = ref<API.GwGrantEffectiveItem[]>([])
const effQueried = ref(false)
const loadingEff = ref(false)

const effColumns = [
  { title: '模型', dataIndex: 'displayName', customRender: ({ record }: any) => `${record.displayName} (#${record.modelId})` },
  { title: '模型启用', dataIndex: 'enabled', width: 90, customRender: ({ record }: any) => (record.enabled ? '是' : '否') },
  { title: '生效', dataIndex: 'effective', width: 80, customRender: ({ record }: any) => (record.effective ? '是' : '否') },
  { title: '未生效原因', dataIndex: 'reason', customRender: ({ record }: any) => record.reason ?? '-' },
]

const openEffective = () => {
  if (!canView.value) return
  effUserId.value = undefined
  effItems.value = []
  effQueried.value = false
  effVisible.value = true
}

const queryEffective = async () => {
  if (!canView.value) return
  loadingEff.value = true
  try {
    const r = await Api.gwGrant.gwGrantEffective({ user_id: effUserId.value })
    effItems.value = r?.items ?? []
    effQueried.value = true
  }
  finally {
    loadingEff.value = false
  }
}

</script>

<template>
  <section class="ay-panel resource-panel gateway-grants">
    <div class="ay-panel-inner">
      <div class="panel-heading"><h2>模型授权</h2><span class="muted">用户与角色的模型访问授权</span></div>
      <p class="model-access-hint">可用模型由用户和角色授权共同决定，需同时满足模型启用、授权未过期及账户已初始化。</p>
      <div class="table-toolbar">
        <div class="filters">
          <ConsoleSelect
            v-model="filters.subjectType"
            aria-label="授权对象类型"
            :options="[{ label: '全部对象', value: '' }, { label: '用户', value: 'USER' }, { label: '角色', value: 'ROLE' }]"
          />
          <label class="search-input grant-id-filter"><ConsoleInput v-model="filters.subjectId" inputmode="numeric" placeholder="对象 ID" aria-label="授权对象 ID" /></label>
          <label class="search-input grant-id-filter"><ConsoleInput v-model="filters.modelId" inputmode="numeric" placeholder="模型 ID" aria-label="授权模型 ID" /></label>
          <ConsoleSelect
            v-model="filters.scope"
            aria-label="授权状态范围"
            :options="[{ label: '有效授权', value: 'active' }, { label: '全部授权', value: 'all' }]"
          />
        </div>
        <div class="ay-actions">
          <button v-if="canManage" type="button" class="ay-btn ay-btn-primary" @click="openConfig"><Icon class="icon" icon="ant-design:plus-outlined" />配置授权</button>
          <button v-if="canView" type="button" class="ay-btn" @click="openEffective">用户有效授权集</button>
        </div>
      </div>
      <p v-if="loadError" class="callout" role="alert">{{ loadError }} <button class="ay-link" type="button" @click="loadGrants">重试</button></p>
      <a-spin :spinning="loading">
        <div class="table-scroll" tabindex="0" role="region" aria-label="模型授权表格，可横向滚动" :aria-busy="loading">
          <table v-table-actions class="ay-table grant-table"><thead><tr><th>#</th><th>对象类型</th><th>对象</th><th>模型</th><th>状态</th><th>过期时间</th><th>备注</th><th>授权时间</th><th>操作</th></tr></thead><tbody>
            <tr v-for="record in rows" :key="record.id"><td>{{ record.id }}</td><td><span class="badge">{{ record.subjectType === 'USER' ? '用户' : '角色' }}</span></td><td><strong>{{ record.subjectName || `#${record.subjectId}` }}</strong><small>#{{ record.subjectId }}</small></td><td>{{ record.modelDisplayName || `#${record.modelId}` }}<small>#{{ record.modelId }}</small></td><td><span class="status" :class="{ disabled: record.status !== 'active' }"><i class="dot"></i>{{ statusLabel(record.status) }}</span></td><td>{{ formatTime(record.expiresAt) }}</td><td class="grant-note">{{ record.note || '—' }}</td><td>{{ formatTime(record.createdAt) }}</td><td><button v-if="canManage && record.status !== 'revoked'" type="button" class="ay-link" @click="revokeGrant(record)">撤销</button><span v-else class="muted">—</span></td></tr>
            <tr v-if="!rows.length"><td colspan="9" class="empty">{{ loading ? '正在加载授权…' : loadError ? '授权列表暂不可用' : '暂无符合条件的授权记录' }}</td></tr>
          </tbody></table>
        </div>
      </a-spin>
      <FrontPager :model-value="page" :size="pageSize" :total="total" label="模型授权" @update:model-value="page = $event" @update:size="pageSize = $event" />
    </div>

    <!-- 配置授权（M7 全量替换） -->
    <ConsoleDialog v-model:open="configVisible" wrap-class-name="gateway-dialog" :title="configTitle" :width="960" :mask-closable="false" :closable="!saving" :keyboard="!saving" destroy-on-close>

      <a-form layout="inline" style="margin-bottom: 12px">
        <a-form-item label="对象类型">
          <a-select
            v-model:value="configForm.subject_type"
            style="width: 96px"
            :options="subjectTypeOptions"
          />
        </a-form-item>
        <a-form-item label="对象 ID">
          <a-input-number
            v-model:value="configForm.subject_id"
            :min="1"
            placeholder="平台用户/角色 id"
            style="width: 160px"
          />
        </a-form-item>
        <a-form-item>
          <a-button :loading="loadingCurrent" @click="loadCurrent">
            加载当前授权
          </a-button>
        </a-form-item>
      </a-form>

      <a-alert v-if="currentLoadFailed && !loadingCurrent" type="error" show-icon message="当前授权加载失败，不能保存。请重新加载。" />
      <a-alert v-if="missingGrantCount" type="warning" show-icon :message="`已忽略 ${missingGrantCount} 个已删除模型的历史授权，保存时会撤销这些失效授权。`" />
      <a-table
        :data-source="configForm.items"
        :columns="itemColumns"
        row-key="key"
        size="small"
        :pagination="false"
        :scroll="{ x: 740 }"
        bordered
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.dataIndex === 'model_id'">
            <a-select
              v-model:value="record.model_id"
              :options="modelOptions"
              show-search
              option-filter-prop="label"
              placeholder="选择模型（草稿状态亦可预授权）"
              style="width: 100%"
            />
          </template>
          <template v-else-if="column.dataIndex === 'expires'">
            <ConsoleDate
              :model-value="record.expires?.format('YYYY-MM-DD HH:mm:ss') ?? ''"
              type="dateTime"
              placeholder="留空 = 长期有效"
              @update:model-value="record.expires = $event ? dayjs($event) : undefined"
            />
          </template>
          <template v-else-if="column.dataIndex === 'note'">
            <ConsoleInput v-model:value="record.note" placeholder="备注（可选）" />
          </template>
          <template v-else-if="column.dataIndex === 'ACTION'">
            <a-button danger size="small" type="link" @click="removeItem(index)">
              删除
            </a-button>
          </template>
        </template>
      </a-table>
      <a-button block type="dashed" style="margin-top: 8px" @click="addItem">
        + 添加模型
      </a-button>

      <template #footer>
        <a-space>
          <a-button @click="configVisible = false">
            取消
          </a-button>
          <a-button type="primary" :loading="saving" :disabled="loadingCurrent || currentLoadFailed" @click="saveConfig">
            保存（全量替换）
          </a-button>
        </a-space>
      </template>
    </ConsoleDialog>

    <!-- 用户有效授权集（M10，Key 表单数据源） -->
    <ConsoleDialog v-model:open="effVisible" wrap-class-name="gateway-dialog" title="用户有效授权集" :width="640" :footer="null">
      <a-form layout="inline" style="margin-bottom: 12px">
        <a-form-item label="平台用户 ID">
          <a-input-number
            v-model:value="effUserId"
            :min="1"
            placeholder="缺省 = 当前登录用户"
            style="width: 180px"
          />
        </a-form-item>
        <a-form-item>
          <a-button type="primary" :loading="loadingEff" @click="queryEffective">
            查询
          </a-button>
        </a-form-item>
      </a-form>

      <a-table
        v-if="effQueried && effItems.length"
        :data-source="effItems"
        :columns="effColumns"
        row-key="modelId"
        size="small"
        :pagination="false"
        :scroll="{ x: 520 }"
        bordered
      />
    </ConsoleDialog>
    <ConsoleDialog v-model:open="revokeVisible" wrap-class-name="gateway-dialog" title="撤销模型授权" :width="560" ok-text="撤销" ok-type="danger" :confirm-loading="revoking" @ok="confirmRevoke">
      <p v-if="revokeTarget">将撤销「{{ revokeTarget.subjectName || revokeTarget.subjectId }}」对「{{ revokeTarget.modelDisplayName || revokeTarget.modelId }}」的授权，确认继续？</p>
    </ConsoleDialog>
  </section>
</template>

<style scoped>
.gateway-grants { min-width: 0; }
.grant-id-filter { width: 120px; min-width: 100px; }
.grant-table { min-width: 1120px; }
.grant-note { max-width: 200px; white-space: normal; overflow-wrap: anywhere; }
.grant-table th:last-child, .grant-table td:last-child:not([colspan]) { position: sticky; right: 0; background: white; }
.grant-table th:last-child { background: #f7f9fd; }
</style>
