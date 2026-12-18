import { dashboardIcons } from './dashboardIcons';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Api from '@/api/';
import { hasPermission } from '@/permission';
import { useUserStore } from '@/store/modules/user';
import { aggregateDashboard, compactNumber, formatMoney, resolveDateRange } from './aggregate';
import type { DashboardChartKey, DashboardScope, DatePreset } from './aggregate';
import type { GwDashboardRow, GwDashboardHealth } from '@/api/backend/api/gateway';
import { useRoute } from 'vue-router';

export function useDashboard() {
  const route = useRoute();
  const userStore = useUserStore();
  const selfName = computed(() => userStore.userInfo?.nickname || userStore.userInfo?.username || '本人');
  const canViewOrg = ref(hasPermission('gw:conv:manage'));
  const scope = ref<DashboardScope>('self');
  const preset = ref<DatePreset>('all');
  const customStart = ref('');
  const customEnd = ref('');
  const model = ref('all');
  const chart = ref<DashboardChartKey>('count');
  const rows = ref<GwDashboardRow[]>([]);
  const health = ref<GwDashboardHealth | null>(null);
  const loading = ref(false);
  const hasData = ref(false);
  // 按统计范围和日期复用已展示的数据，切回 tab 时原位更新，不先清空卡片。
  const snapshots = new Map<string, { rows: GwDashboardRow[]; health: GwDashboardHealth | null }>();
  const error = ref('');
  const account = ref<API.GwAccountDetail | null>(null);
  const accountLoading = ref(false);
  const accountError = ref('');
  let request = 0;
  let accountRequest = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const range = computed(() => resolveDateRange({ days: preset.value, start: customStart.value, end: customEnd.value }));
  const rangeError = computed(() => range.value.error);
  // Scope is enforced by numeric user ID on the server, never by display name.
  const data = computed(() => rangeError.value ? aggregateDashboard([], { days: 1, chart: chart.value }) : aggregateDashboard(rows.value, {
    scope: 'org', model: model.value, days: preset.value, chart: chart.value,
    start: customStart.value, end: customEnd.value,
  }));
  // 总量与排行默认统计全部数据；未选日期时，趋势单独展示最近 30 个自然日。
  const trend = computed(() => aggregateDashboard(rangeError.value ? [] : rows.value, {
    scope: 'org', model: model.value, days: range.value.start ? preset.value : 30, chart: chart.value,
    start: customStart.value, end: customEnd.value,
  }));
  const userNames = computed(() => new Map(rows.value.map(row => [row.user, row.userName])));
  const userAvatars = computed(() => new Map(rows.value.map(row => [row.user, row.userAvatar])));
  const modelOptions = computed(() => [
    { label: '全部模型', value: 'all' },
    ...[...new Set(rows.value.map(row => row.model))].map(name => ({ label: name, value: name })),
  ]);
  const budget = computed(() => {
    if (!account.value) return null;
    const used = Number(account.value.used_quota ?? 0) / 500000;
    const remaining = Number(account.value.quota ?? 0) / 500000;
    const total = used + remaining;
    return { used, total, remaining, percent: total > 0 ? Math.min(100, Math.max(0, used / total * 100)) : 0 };
  });
  const metrics = computed(() => {
    const t = data.value.total;
    const unavailable = !hasData.value || !!error.value || !!rangeError.value;
    return [
      { label: '调用次数', icon: dashboardIcons.calls, value: t.count.toLocaleString(), unit: '次', note: `按请求去重；已记录尝试 ${t.attempts.toLocaleString()} 次，含重试` },
      { label: '额度消耗', icon: dashboardIcons.quota, value: formatMoney(t.quota), unit: '元', note: '消费日志记录的已结算金额' },
      { label: 'Token 用量', icon: dashboardIcons.tokens, value: compactNumber(t.tokens), unit: 'Token', note: '消费日志记录的输入 + 输出 Token' },
      { label: '调用成功率', icon: dashboardIcons.success, value: t.successRate === null ? '—' : t.successRate.toFixed(2), unit: t.successRate === null ? '' : '%', note: `成功请求 / 全部请求；结果未完整记录 ${t.unknown.toLocaleString()} 次` },
      { label: '输入 Token', icon: dashboardIcons.input, value: compactNumber(t.inputTokens), unit: 'Token' },
      { label: '输出 Token', icon: dashboardIcons.output, value: compactNumber(t.outputTokens), unit: 'Token' },
      { label: '平均 RPM', icon: dashboardIcons.rpm, value: t.rpm.toFixed(2), unit: '次/分钟', note: '请求数 / 所选自然日分钟数' },
      { label: '平均 TPM', icon: dashboardIcons.tpm, value: compactNumber(t.tpm), unit: 'Token/分钟', note: 'Token / 所选自然日分钟数' },
    ].map(item => unavailable ? { ...item, value: '—', unit: '' } : item);
  });

  async function refreshAccount() {
    const current = ++accountRequest;
    accountLoading.value = true;
    accountError.value = '';
    account.value = null;
    try {
      const result = await Api.gateway.quotaSelf();
      if (!disposed && current === accountRequest) account.value = result;
    } catch (e: any) {
      if (!disposed && current === accountRequest) accountError.value = e?.message || '账户额度读取失败，请确认模型账户已初始化后重试';
    } finally {
      if (!disposed && current === accountRequest) accountLoading.value = false;
    }
  }

  async function load() {
    const current = ++request;
    const key = snapshotKey();
    restoreSnapshot();
    error.value = '';
    if (rangeError.value) { loading.value = false; return; }
    loading.value = true;
    try {
      const result = await Api.gateway.dashboardOverview({ start: range.value.start || undefined, end: range.value.end || undefined, scope: scope.value });
      if (disposed || current !== request) return;
      canViewOrg.value = result.can_view_org;
      rows.value = result.rows ?? [];
      health.value = result.health ?? null;
      hasData.value = true;
      snapshots.delete(key);
      snapshots.set(key, { rows: rows.value, health: health.value });
      if (snapshots.size > 10) snapshots.delete(snapshots.keys().next().value!);
      if (model.value !== 'all' && !rows.value.some(row => row.model === model.value)) model.value = 'all';
    } catch (e: any) {
      if (!disposed && current === request) error.value = e?.message || '看板统计加载失败，请重试';
    } finally {
      if (!disposed && current === request) loading.value = false;
    }
  }

  function refresh() {
    clearTimeout(timer);
    return Promise.all([load(), refreshAccount()]);
  }
  function snapshotKey() {
    return JSON.stringify([scope.value, range.value.start, range.value.end]);
  }
  function restoreSnapshot() {
    const snapshot = snapshots.get(snapshotKey());
    rows.value = snapshot?.rows ?? [];
    health.value = snapshot?.health ?? null;
    hasData.value = !!snapshot;
  }
  watch([scope, range], () => {
    ++request;
    restoreSnapshot();
    error.value = '';
    loading.value = !rangeError.value;
    clearTimeout(timer);
    timer = setTimeout(load, 250);
  });
  watch(() => route.query.scope, value => { if (value === 'self') scope.value = 'self'; }, { immediate: true });
  onMounted(refresh);
  onBeforeUnmount(() => { disposed = true; ++request; ++accountRequest; clearTimeout(timer); });

  return {
    scope, preset, customStart, customEnd, model, chart, loading, hasData, error,
    canViewOrg, selfName, data, trend, range, rangeError, metrics, modelOptions, health,
    account, accountLoading, accountError, budget, refreshAccount, refresh, userNames, userAvatars,
  };
}
