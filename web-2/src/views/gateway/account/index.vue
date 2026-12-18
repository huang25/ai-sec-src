<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import Api from '@/api/';
import FrontPager from '@/components/basic/front-pager/index.vue';
import { Icon } from '@/components/basic/icon';
import { useConversationLogNavigation } from '@/hooks/useConversationLogNavigation';
import { useGatewayPermissions } from '@/hooks/useGatewayPermissions';

defineOptions({ name: 'GwEmployees' });
const { canViewOrganizationCallLogs: canViewCallLogs, openCallLogs: navigateCallLogs } = useConversationLogNavigation();
const { can } = useGatewayPermissions();
const canViewAccounts = computed(() => can('gw:account:view'));
const canViewGrants = computed(() => canViewAccounts.value && can('grant:view'));
const canGrant = computed(() => canViewGrants.value && can('grant:manage'));
const canAdjustQuota = computed(() => canViewAccounts.value && can('gw:quota:adjust'));
const canViewQuota = computed(() => canViewAccounts.value && can('gw:quota:view'));

const rows = ref<API.GwEmployeeRow[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const keyword = ref('');
const status = ref<'all' | 'enabled' | 'disabled'>('all');
const loading = ref(false);
const loadError = ref('');
const batchMode = ref(false);
const selected = ref<number[]>([]);
const selectedEmployees = ref<API.GwEmployeeRow[]>([]);
const models = ref<Pick<API.GwModel, 'id' | 'displayName' | 'status'>[]>([]);
const modal = ref<'grant' | 'quota' | 'history' | ''>('');
const target = ref<API.GwEmployeeRow>();
const grantTargets = ref<number[]>([]);
const grantIds = ref<number[]>([]);
const grantModels = computed(() => models.value.filter(model => (canGrant.value && model.status === 'enabled') || grantIds.value.includes(model.id)));
const grantLoadFailed = ref(false);
const missingGrantIds = ref<number[]>([]);
const quotaMode = ref<'add' | 'subtract' | 'override'>('add');
const quotaAmount = ref<number>();
const quotaReason = ref('');
const saving = ref(false);
const historyUserId = ref<number>();
const historyOptions = ref<{ label: string, value: number }[]>([]);
const historyRows = ref<NonNullable<API.GwJournalPageResult['items']>>([]);
const historyTotal = ref(0);
const historyLoading = ref(false);
const historyError = ref('');
const historyPage = ref(1);
const historySize = ref(10);
let listRequest = 0;
let historyRequest = 0;
let disposed = false;

const modalVisible = computed({
  get: () => modal.value !== '',
  set: (visible: boolean) => { if (!visible) modal.value = ''; },
});
const pageSelected = computed(() => rows.value.length > 0 && rows.value.every(row => selected.value.includes(row.id)));
const pagePartiallySelected = computed(() => rows.value.some(row => selected.value.includes(row.id)) && !pageSelected.value);
const quotaYuan = (value: number) => (value / 500000).toFixed(2);
// new-api quota is remaining balance; the allocated total includes lifetime usage.
const quotaTotal = (row: API.GwEmployeeRow) => row.quota + row.used_quota;
const percent = (row: API.GwEmployeeRow) => quotaTotal(row) > 0 ? Math.min(100, row.used_quota / quotaTotal(row) * 100) : 0;
const quotaPreviewRows = computed(() => target.value ? [target.value] : selectedEmployees.value);
const quotaDirections = [{ value: 'add', label: '增加额度' }, { value: 'subtract', label: '减少额度' }, { value: 'override', label: '设为余额' }] as const;
const quotaPreview = (row: API.GwEmployeeRow) => {
  const amount = Math.round((Number.isFinite(quotaAmount.value) ? Number(quotaAmount.value) : 0) * 500000);
  const remaining = quotaMode.value === 'override' ? amount : row.quota + (quotaMode.value === 'subtract' ? -amount : amount);
  return quotaYuan(remaining);
};

async function loadRows() {
  if (!canViewAccounts.value) return;
  const request = ++listRequest;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await Api.gateway.employeeList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keyword.value.trim() || undefined,
      status: status.value,
    });
    if (request !== listRequest || disposed) return;
    rows.value = result?.items ?? [];
    total.value = result?.total ?? 0;
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value));
    if (page.value > lastPage) page.value = lastPage;
  } catch (error: any) {
    if (request !== listRequest || disposed) return;
    rows.value = [];
    total.value = 0;
    loadError.value = error?.message || '员工列表加载失败，请重试';
  } finally {
    if (request === listRequest && !disposed) loading.value = false;
  }
}

async function loadModels() {
  if (!canViewGrants.value) return;
  try {
    const result = await Api.gwGrant.gwGrantModels();
    if (!canViewGrants.value || disposed) return;
    models.value = result?.items ?? [];
  } catch {
    models.value = [];
    grantLoadFailed.value = true;
    message.error('读取可授权模型失败，请关闭后重试');
  }
}

watch(page, loadRows);
function resetPage() {
  if (page.value !== 1) page.value = 1;
  else void loadRows();
}
watch([pageSize, status], resetPage);
let searchTimer: ReturnType<typeof setTimeout>;
watch(keyword, () => {
  ++listRequest;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(resetPage, 250);
});
onBeforeUnmount(() => {
  disposed = true;
  ++listRequest;
  ++historyRequest;
  clearTimeout(searchTimer);
});
onMounted(() => {
  loadRows();
});

function toggle(rowId: number) {
  selected.value = selected.value.includes(rowId)
    ? selected.value.filter(id => id !== rowId)
    : [...selected.value, rowId];
  const row = rows.value.find(item => item.id === rowId);
  selectedEmployees.value = selectedEmployees.value.filter(item => item.id !== rowId);
  if (row && selected.value.includes(rowId)) selectedEmployees.value.push(row);
}

function togglePage(checked: boolean) {
  const currentIds = rows.value.map(row => row.id);
  selected.value = checked
    ? [...new Set([...selected.value, ...currentIds])]
    : selected.value.filter(id => !currentIds.includes(id));
  selectedEmployees.value = selectedEmployees.value.filter(item => !currentIds.includes(item.id));
  if (checked) selectedEmployees.value.push(...rows.value);
}

function togglePageInput(event: Event) {
  togglePage((event.target as HTMLInputElement).checked);
}

function exitBatch() {
  selected.value = [];
  selectedEmployees.value = [];
  batchMode.value = false;
}

async function openGrant(row?: API.GwEmployeeRow) {
  if (!canViewGrants.value || saving.value) return;
  target.value = row;
  grantTargets.value = row ? [row.id] : [...selected.value];
  grantIds.value = [];
  grantLoadFailed.value = false;
  missingGrantIds.value = [];
  modal.value = 'grant';
  saving.value = true;
  try {
    await Promise.all([loadModels(), loadSharedGrants(grantTargets.value)]);
    if (!grantLoadFailed.value) {
      // 两个请求均完成后再核对，避免模型列表尚未返回时误清空授权。
      const availableIds = new Set(models.value.map(model => model.id));
      missingGrantIds.value = grantIds.value.filter(id => !availableIds.has(id));
      grantIds.value = grantIds.value.filter(id => availableIds.has(id));
    }
  } finally {
    saving.value = false;
  }
}

async function loadSharedGrants(userIds: number[]) {
  try {
    const results = await Promise.all(userIds.map(async userId => {
      const items: NonNullable<API.GwGrantPageResult['items']> = [];
      for (let page = 1; ; page++) {
        const result = await Api.gwGrant.gwGrantList({
          subject_type: 'USER', subject_id: userId, active_only: false, page, pageSize: 100,
        });
        items.push(...(result?.items ?? []));
        if (!result?.items?.length || items.length >= (result.total ?? 0)) break;
      }
      return items;
    }));
    if (!canViewGrants.value || disposed) return;
    const modelSets = results.map(items => new Set(items
      .filter(item => item.status === 'active' && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()))
      .map(item => item.modelId)));
    grantIds.value = modelSets.length ? [...modelSets[0]].filter(id => modelSets.every(set => set.has(id))) : [];
  } catch {
    grantLoadFailed.value = true;
    message.error('读取当前授权失败，已禁止保存以避免误撤销');
    grantIds.value = [];
  }
}

async function saveGrant() {
  if (!canGrant.value || saving.value || !grantTargets.value.length || grantLoadFailed.value) return;
  saving.value = true;
  const results = await Promise.allSettled(grantTargets.value.map(userId => Api.gwGrant.gwGrantReplace({
    subject_type: 'USER', subject_id: userId, items: grantIds.value.map(model_id => ({ model_id })),
  })));
  saving.value = false;
  const failed = results.filter(item => item.status === 'rejected').length;
  if (failed) {
    message.warning(`已保存 ${results.length - failed} 人，${failed} 人失败，请重试`);
    void loadRows();
    return;
  }
  message.success(`已为 ${results.length} 位员工更新模型授权`);
  modal.value = '';
  loadRows();
}

function openQuota(row?: API.GwEmployeeRow) {
  if (!canAdjustQuota.value || saving.value) return;
  target.value = row;
  grantTargets.value = row ? [row.id] : [...selected.value];
  quotaMode.value = 'add';
  quotaAmount.value = undefined;
  quotaReason.value = '';
  modal.value = 'quota';
}

async function saveQuota() {
  if (!canAdjustQuota.value || saving.value) return;
  if (!grantTargets.value.length || quotaAmount.value == null || !Number.isFinite(quotaAmount.value) || quotaAmount.value < 0 || !quotaReason.value.trim()) {
    message.warning('请填写有效金额和调整原因');
    return;
  }
  saving.value = true;
  try {
    if (grantTargets.value.length === 1) {
      await Api.gateway.quotaAdjust(
        { userId: grantTargets.value[0] },
        { mode: quotaMode.value, value: Math.round(quotaAmount.value * 500000), reason: quotaReason.value.trim() },
        { showSuccessMsg: false },
      );
      message.success('额度调整完成');
    } else {
      const result = await Api.gateway.quotaBatchAdjust({
        user_ids: grantTargets.value,
        mode: quotaMode.value,
        amount_yuan: quotaAmount.value,
        reason: quotaReason.value.trim(),
      });
      if (result.failed) message.warning(`${result.succeeded} 人成功，${result.failed} 人失败`);
      else message.success(`已为 ${result.succeeded} 位员工调整额度`);
    }
    modal.value = '';
    loadRows();
  } finally {
    saving.value = false;
  }
}

function openHistory(row?: API.GwEmployeeRow) {
  if (!canViewQuota.value) return;
  target.value = row;
  historyUserId.value = row?.id;
  historyRows.value = [];
  historyTotal.value = 0;
  historyPage.value = 1;
  historyOptions.value = rows.value.map(row => ({ label: `${row.name} · ${row.username}`, value: row.id }));
  modal.value = 'history';
}

async function searchHistoryEmployees(value: string) {
  if (!canViewQuota.value) return;
  if (!value.trim()) {
    historyOptions.value = rows.value.map(row => ({ label: `${row.name} · ${row.username}`, value: row.id }));
    return;
  }
  try {
    const result = await Api.gateway.employeeList({ page: 1, pageSize: 50, keyword: value.trim(), status: 'all' });
    historyOptions.value = (result?.items ?? []).map(row => ({ label: `${row.name} · ${row.username}`, value: row.id }));
  } catch {
    historyOptions.value = [];
  }
}

async function loadHistory() {
  if (!canViewQuota.value) return;
  const request = ++historyRequest;
  historyLoading.value = true;
  historyError.value = '';
  try {
    const result = historyUserId.value
      ? await Api.gateway.quotaJournal({ userId: historyUserId.value, page: historyPage.value, pageSize: historySize.value })
      : await Api.gateway.quotaJournalAll({ page: historyPage.value, pageSize: historySize.value });
    if (request !== historyRequest || disposed) return;
    historyRows.value = result?.items ?? [];
    historyTotal.value = result?.total ?? 0;
  } catch (error: any) {
    if (request !== historyRequest || disposed) return;
    historyRows.value = [];
    historyTotal.value = 0;
    historyError.value = error?.message || '额度调整记录加载失败，请重试';
  } finally {
    if (request === historyRequest && !disposed) historyLoading.value = false;
  }
}

watch([modal, historyPage, historyUserId, historySize], ([current, , userId, size], [previous, , previousUser, previousSize]) => {
  if (current !== 'history') { ++historyRequest; return; }
  if (previous === 'history' && (userId !== previousUser || size !== previousSize) && historyPage.value !== 1) {
    historyPage.value = 1;
    return;
  }
  void loadHistory();
});

function openCallLogs(row: API.GwEmployeeRow) {
  return navigateCallLogs({ platform_user_id: String(row.id), scope: 'org' });
}

function confirmBatchGrant() {
  if (selected.value.length) openGrant();
}

function confirmBatchQuota() {
  if (selected.value.length) openQuota();
}

watch([canViewAccounts, canViewGrants, canGrant, canAdjustQuota, canViewQuota], () => {
  if ((modal.value === 'grant' && !canViewGrants.value)
    || (modal.value === 'quota' && !canAdjustQuota.value)
    || (modal.value === 'history' && !canViewQuota.value)) modal.value = '';
  if (!canViewGrants.value) { models.value = []; grantIds.value = []; }
  if (!canGrant.value && !canAdjustQuota.value) exitBatch();
  if (!canViewQuota.value) { ++historyRequest; historyRows.value = []; }
  if (!canViewAccounts.value) { ++listRequest; rows.value = []; total.value = 0; loading.value = false; }
}, { flush: 'sync' });
</script>

<template>
  <section v-if="canViewAccounts" class="ay-panel resource-panel employee-page">
    <div class="ay-panel-inner">
    <div class="table-toolbar">
      <div class="filters">
        <ConsoleSearch class="search-input" v-model="keyword" placeholder="搜索员工、邮箱或部门" aria-label="搜索员工模型与额度" />
        <ConsoleSelect
          v-model="status"
          aria-label="员工状态筛选"
          :options="[{ label: '全部状态', value: 'all' }, { label: '已启用', value: 'enabled' }, { label: '已停用', value: 'disabled' }]"
        />
      </div>
      <div class="ay-actions">
        <button v-if="!batchMode && (canGrant || canAdjustQuota)" class="ay-btn" type="button" @click="batchMode = true">批量设置</button>
        <button v-if="canViewQuota" class="ay-btn" type="button" @click="openHistory()"><Icon class="icon" icon="ant-design:history-outlined" />额度调整记录</button>
      </div>
    </div>

    <div v-if="batchMode" class="review-batch-bar">
      <span>已选 {{ selected.length }} 位员工</span>
      <button v-if="canGrant" class="ay-link" type="button" :disabled="!selected.length" @click="confirmBatchGrant">批量模型授权</button>
      <button v-if="canAdjustQuota" class="ay-link" type="button" :disabled="!selected.length" @click="confirmBatchQuota">批量管理额度</button>
      <button class="ay-link" type="button" @click="exitBatch">退出批量设置</button>
    </div>
    <p v-if="loadError" class="callout" role="alert">{{ loadError }} <button class="ay-link" type="button" @click="loadRows">重试</button></p>

    <a-spin :spinning="loading">
      <div class="table-scroll">
        <table v-table-actions class="ay-table employee-table">
          <colgroup>
            <col v-if="batchMode" style="width: 42px" />
            <col style="width: 160px" /><col style="width: 140px" /><col style="width: 100px" />
            <col /><col style="width: 220px" /><col style="width: 248px" />
          </colgroup>
          <thead>
            <tr>
              <th v-if="batchMode" class="employee-check-cell"><input type="checkbox" aria-label="选择本页员工" :checked="pageSelected" :indeterminate="pagePartiallySelected" :disabled="loading || !rows.length" @change="togglePageInput" /></th>
              <th>员工</th><th>部门 / 员工状态</th><th>模型账户</th><th>已授权模型</th>
              <th>平台额度：已用 / 总额（元）</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="record in rows" :key="record.id">
              <td v-if="batchMode" class="employee-check-cell"><input type="checkbox" :aria-label="`选择员工 ${record.name}`" :checked="selected.includes(record.id)" @change="toggle(record.id)" /></td>
              <td><strong>{{ record.name }}</strong><small>{{ record.email || record.username }}</small></td>
              <td>{{ record.department || '未分配部门' }}<small>{{ record.enabled ? '已启用' : '已停用' }}</small></td>
              <td>
                <span class="status" :class="{ disabled: record.account_status !== 'initialized' }"><i class="dot"></i>{{ record.account_status === 'initialized' ? '已就绪' : record.account_status === 'failed' ? '初始化失败' : '待初始化' }}</span>
                <small v-if="record.account_error" :title="record.account_error">查看失败原因</small>
              </td>
              <td><div v-if="record.models.length" class="model-list" :title="record.models.join('、')">{{ record.models.join('、') }}</div><span v-else class="muted">未授权</span></td>
              <td>
                <span class="mono">{{ quotaYuan(record.used_quota) }} / {{ quotaYuan(quotaTotal(record)) }} 元</span>
                <div class="mini-progress" role="progressbar" :aria-valuenow="percent(record)" aria-valuemin="0" aria-valuemax="100" :aria-label="`${record.name} 额度使用比例`"><i :style="{ width: `${percent(record)}%` }" /></div>
                <small>剩余 {{ quotaYuan(record.quota) }} 元</small>
              </td>
              <td>
                <div class="review-row-actions">
                  <button v-if="canViewGrants" class="ay-link" type="button" @click="openGrant(record)">{{ canGrant ? '模型授权' : '查看授权' }}</button>
                  <button v-if="canAdjustQuota" class="ay-link" type="button" :disabled="record.account_status !== 'initialized'" @click="openQuota(record)">管理额度</button>
                  <button v-if="canViewCallLogs" class="ay-link" type="button" @click="openCallLogs(record)">调用日志</button>
                </div>
              </td>
            </tr>
            <tr v-if="!rows.length"><td :colspan="batchMode ? 7 : 6" class="empty">{{ loading ? '正在加载员工…' : loadError ? '员工列表暂不可用' : '暂无匹配员工' }}</td></tr>
          </tbody>
        </table>
      </div>
    </a-spin>

    <FrontPager :model-value="page" :size="pageSize" :total="total" label="员工" @update:model-value="page = $event" @update:size="pageSize = $event" />
    </div>

    <ConsoleDialog v-model:open="modalVisible" wrap-class-name="gateway-dialog" :width="modal === 'history' ? 960 : modal === 'quota' ? 740 : 560" :title="modal === 'grant' ? '模型授权' : modal === 'quota' ? '管理额度' : '额度调整记录'">
      <template v-if="modal === 'grant'">

        <a-alert v-if="grantLoadFailed" type="error" show-icon message="当前授权加载失败，不能保存。关闭后重试。" class="modal-alert" />
        <a-alert v-if="missingGrantIds.length" type="warning" show-icon :message="`已忽略 ${missingGrantIds.length} 个已删除模型的历史授权${canGrant ? '，保存时会撤销这些失效授权' : ''}。`" class="modal-alert" />
        <div class="modal-target">{{ target ? `${target.name} · ${target.department || '未分配部门'}` : `已选择 ${grantTargets.length} 位员工` }}</div>

        <div v-if="saving" role="status">正在读取授权…</div>
        <label v-for="model in grantModels" :key="model.id" class="gateway-check-option"><input v-model="grantIds" type="checkbox" :value="model.id" :disabled="!canGrant || saving || grantLoadFailed" /><span><strong>{{ model.displayName }}</strong><small>{{ model.status === 'enabled' ? '已启用' : '未启用' }}</small></span></label>
        <p v-if="!saving && !grantLoadFailed && !grantModels.length" class="muted">{{ canGrant ? '暂无可授权模型' : '暂无直接模型授权' }}</p>
      </template>
      <template v-else-if="modal === 'quota'">
        <div class="modal-target">{{ target ? target.name : `已选择 ${grantTargets.length} 位员工` }}</div>
        <div class="gateway-quota-fields">
          <fieldset class="gateway-quota-direction"><legend>调整方式</legend><label v-for="direction in quotaDirections" :key="direction.value" :class="{ selected: quotaMode === direction.value }"><input v-model="quotaMode" type="radio" name="quota-direction" :value="direction.value" />{{ direction.label }}</label></fieldset>
          <label>{{ grantTargets.length > 1 ? '每位员工的调整金额（元）' : '额度数量（元）' }}<span class="gateway-quota-amount"><span aria-hidden="true">{{ quotaMode === 'add' ? '+' : quotaMode === 'subtract' ? '−' : '=' }}</span><ConsoleInput v-model.number="quotaAmount" type="number" min="0" step="0.0001" aria-label="调整额度数量（元）" /></span></label>
        </div>
        <p class="gateway-quota-summary">共 {{ grantTargets.length }} 位员工，每人{{ quotaMode === 'add' ? '增加' : quotaMode === 'subtract' ? '减少' : '余额设为' }} {{ quotaAmount || 0 }} 元。已用额度保持不变。</p>
        <a-form layout="vertical">
          <a-form-item label="调整原因"><ConsoleInput multiline v-model:value="quotaReason" :maxlength="500" show-count :rows="3" /></a-form-item>
        </a-form>
        <div class="gateway-dialog-table-scroll"><table class="gateway-dialog-table"><thead><tr><th>员工</th><th>当前剩余（元）</th><th>调整后剩余（元）</th></tr></thead><tbody><tr v-for="employee in quotaPreviewRows" :key="employee.id"><td>{{ employee.name }}</td><td>{{ quotaYuan(employee.quota) }}</td><td>{{ quotaPreview(employee) }}</td></tr></tbody></table></div>

      </template>
      <template v-else>
        <a-select v-model:value="historyUserId" allow-clear show-search option-filter-prop="label" placeholder="全部员工" class="full-width history-select" :options="historyOptions" @search="searchHistoryEmployees" />
        <p v-if="historyError" role="alert">{{ historyError }} <a-button type="link" @click="loadHistory">重试</a-button></p>
        <a-spin :spinning="historyLoading">
          <div class="gateway-dialog-table-scroll"><table class="gateway-dialog-table"><thead><tr><th>员工</th><th>调整记录</th><th>时间</th></tr></thead><tbody>
            <tr v-for="item in historyRows" :key="item.id"><td class="history-employee"><strong>{{ item.platform_username || '未关联平台用户' }}</strong><small v-if="item.platform_user_id">平台用户 ID：{{ item.platform_user_id }}</small></td><td :title="item.content">{{ item.display_content || '未记录调整内容' }}</td><td>{{ new Date(item.created_at * 1000).toLocaleString() }}</td></tr>
            <tr v-if="!historyRows.length"><td colspan="3">{{ historyLoading ? '正在加载记录…' : historyError ? '记录暂不可用' : '暂无额度调整记录' }}</td></tr>
          </tbody></table></div>
        </a-spin>
        <FrontPager
          v-model="historyPage"
          :size="historySize"
          :total="historyTotal"
          :size-options="[]"
          :disabled="historyLoading"
          label="额度变动"
        />
      </template>
      <template #footer>
        <a-button @click="modal = ''">取消</a-button>
        <a-button v-if="(modal === 'grant' && canGrant) || (modal === 'quota' && canAdjustQuota)" type="primary" :loading="saving" :disabled="modal === 'grant' && (grantLoadFailed || saving)" @click="modal === 'grant' ? saveGrant() : saveQuota()">保存</a-button>
      </template>
    </ConsoleDialog>
  </section>
</template>

<style scoped>
.employee-page { min-width: 0; }
.employee-table { min-width: 1120px; table-layout: fixed; }
.employee-table td { white-space: normal; overflow-wrap: anywhere; }
.employee-check-cell { width: 42px; min-width: 42px; padding-inline: 12px !important; }
.employee-table .mini-progress { margin: 7px 0 5px; }
.secondary { color: var(--ui-muted); font-size: 12px; }
.model-list { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; white-space: normal; line-height: 1.6; overflow-wrap: anywhere; }
.modal-target { margin: 0 0 12px; color: var(--ui-secondary); }
.modal-alert { margin-bottom: 12px; }
.full-width { width: 100%; }
.history-select { margin-bottom: 16px; }
.history-employee small { display: block; color: var(--ui-muted); font-size: 12px; }
@media (max-width: 720px) {
  .table-toolbar, .filters { align-items: stretch; flex-direction: column; }
  .search-input { width: 100%; }
}
</style>
