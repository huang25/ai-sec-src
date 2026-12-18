<template>
  <FrontScope class="dashboard-overview" :aria-busy="loading">
    <section class="overview-toolbar" aria-label="数据概览筛选">
      <div class="ay-tabs overview-analysis-tabs" role="tablist" aria-label="统计范围">
        <button
          v-for="item in scopeOptions"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="scope === item.id"
          @click="dashboardScope = item.id"
        >{{ item.label }}</button>
      </div>
      <div class="overview-filters">
        <div class="overview-model-filter">
          <ConsoleSelect
            v-model="dashboardModel"
            aria-label="看板模型筛选"
            :options="[{ label: '全部模型', value: 'all' }, ...models.map(m => ({ label: m, value: m }))]"
          />
        </div>
        <div class="overview-time-filters">
          <DateRange
            v-model="dashboardDays"
            v-model:start="dashboardStart"
            v-model:end="dashboardEnd"
            label="看板"
          />
          <button
            class="overview-icon-button"
            type="button"
            aria-label="刷新数据概览与账户额度"
            :disabled="loading || accountLoading"
            @click="refreshDashboard"
          ><Icon class="icon" icon="ant-design:reload-outlined" /></button>
        </div>
      </div>
    </section>

      <p v-if="rangeError || error" class="error" role="alert">
        {{ rangeError || error }} <button v-if="error" class="ay-link" @click="refreshDashboard">重试</button>
      </p>

      <!-- 个人账户额度 -->
      <section
        v-if="!isOrgDashboard"
        class="ay-panel overview-account budget-panel"
        aria-label="我的账户额度"
      >
        <div class="ay-panel-inner">
          <div class="budget-heading">
            <div>
              <StatisticsTitle :icon="dashboardIcons.account">我的账户额度</StatisticsTitle>
            </div>
            <button class="ay-link" @click="showQuotaHelp">
              额度与 Token 的区别<Icon class="icon" icon="ant-design:question-circle-outlined" />
            </button>
          </div>
          <p v-if="accountLoading" class="overview-meta" role="status">正在读取账户额度…</p>
          <p v-else-if="accountError" class="error" role="alert">{{ accountError }} <button class="ay-link" @click="refreshAccount">重试</button></p>
          <div v-else-if="budget" class="budget-values budget-values-progress">
            <div class="budget-allocation">
              <span>已用 / 总额度</span>
              <strong>
                {{ budget.used.toFixed(2) }} / {{ budget.total.toFixed(2) }}<small>元</small>
              </strong>
              <div
                class="mini-progress"
                role="progressbar"
                aria-label="我的平台额度使用比例"
                :aria-valuenow="Number(budget.percent.toFixed(1))"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <i :style="{ width: `${budget.percent}%` }" />
              </div>
              <small class="budget-progress-caption">
                已用 {{ budget.percent.toFixed(1) }}% · 剩余 {{ budget.remaining.toFixed(2) }} 元
              </small>
            </div>
            <p>模型账户：{{ account?.newapi_username || '—' }}<br />累计请求：<span class="stat-number">{{ account?.request_count?.toLocaleString() ?? '—' }}</span> 次<br />不随日期与模型筛选变化。</p>
          </div>
        </div>
      </section>

      <section class="ay-panel overview-usage-panel" aria-label="使用统计">
        <div class="ay-panel-inner">
          <StatisticsTitle :icon="dashboardIcons.statistics">使用统计</StatisticsTitle>
          <div class="overview-usage-grid">
            <div v-for="m in metrics" :key="m.label" class="overview-usage-metric">
              <StatisticsTitle tag="span" :icon="m.icon">{{ m.label }}</StatisticsTitle>
              <strong class="stat-number">{{ m.value }}<small>{{ m.unit }}</small></strong>
            </div>
          </div>
        </div>
      </section>

      <!-- 趋势 + 分布 -->
      <div class="ay-console-columns overview-chart-columns">
        <section class="ay-panel">
          <div class="ay-panel-inner">
            <div class="ay-panel-head">
              <div>
                <StatisticsTitle :icon="dashboardIcons.trend">使用趋势</StatisticsTitle>
                <p class="overview-panel-summary">按日汇总 · {{ chartMetricLabel }}</p>
              </div>
              <div class="ay-segmented" aria-label="趋势指标">
                <button
                  v-for="c in chartOptions"
                  :key="c.id"
                  :aria-pressed="dashboardChart === c.id"
                  @click="dashboardChart = c.id"
                >
                  {{ c.label }}
                </button>
              </div>
            </div>
            <OverviewTrendChart :series="trend.series" :metric="dashboardChart" :unit="chartUnit" :label="chartMetricLabel" />
          </div>
        </section>

        <section class="ay-panel">
          <div class="ay-panel-inner">
            <div class="ay-panel-head">
              <StatisticsTitle :icon="dashboardIcons.distribution">模型使用分布</StatisticsTitle>
              <span class="overview-meta">
                {{
                  dashboardDays === 'all' || (dashboardDays === 'custom' && !customStart && !customEnd)
                    ? '全部日期'
                    : dashboardDays === 'custom'
                      ? `${dashboard.days} 天`
                      : dashboard.days === 1
                        ? '今日'
                        : `近${dashboard.days}天`
                }}
              </span>
            </div>
            <div class="ay-distribution">
              <strong>{{ dashboard.total.count.toLocaleString() }}</strong>
              <span>总调用次数</span>
              <div class="ay-distribution-bar" aria-hidden="true">
                <i
                  v-for="(row, i) in dashboard.modelRows"
                  :key="row.name"
                  :style="{
                    width: `${dashboard.total.count ? (row.count / dashboard.total.count) * 100 : 0}%`,
                    background: DIST_COLORS[i % DIST_COLORS.length],
                  }"
                />
              </div>
              <div v-for="(row, i) in dashboard.modelRows" :key="row.name" class="ay-distribution-row">
                <span class="overview-distribution-label">
                  <i class="overview-distribution-marker" :style="{ background: DIST_COLORS[i % DIST_COLORS.length] }" aria-hidden="true" />
                  <span>{{ row.name }}</span>
                </span>
                <span>
                  {{
                    dashboard.total.count
                      ? ((row.count / dashboard.total.count) * 100).toFixed(1)
                      : '0'
                  }}%
                </span>
              </div>
              <p v-if="dashboard.empty && hasData" class="overview-meta">当前范围暂无调用记录</p>
            </div>
          </div>
        </section>
      </div>

      <div class="ay-console-columns overview-details">
        <OverviewRanking
          title="模型消耗排行"
          :rows="dashboard.modelRows"
          :total-quota="dashboard.total.quota"
          :can-view-logs="canViewCallLogs"
          :loading="loading"
          :error="rangeError || error"
          @open-log="goLogs($event)"
        />

        <section class="ay-panel">
          <div class="ay-panel-inner">
            <div class="ay-panel-head">
              <StatisticsTitle :icon="dashboardIcons.performance">性能与运行状态</StatisticsTitle>
              <span class="overview-meta">所选统计范围</span>
            </div>
            <div class="overview-health-row">
              <StatisticsTitle tag="span" :icon="dashboardIcons.latency">平均响应耗时</StatisticsTitle>
              <strong class="overview-health-value">
                <template v-if="dashboard.total.latency !== null">
                  <small>约</small>{{ (dashboard.total.latency / 1000).toFixed(2) }}<small>s</small>
                </template>
                <template v-else>—</template>
              </strong>
            </div>
            <div class="overview-health-row">
              <StatisticsTitle tag="span" :icon="dashboardIcons.failures">失败请求</StatisticsTitle>
              <button v-if="canViewCallLogs" class="overview-health-value" type="button" title="查看失败请求的调用日志" @click="goLogs('', true)">
                {{ dashboard.total.failures.toLocaleString() }}<small>次</small>
              </button>
              <strong v-else class="overview-health-value">{{ dashboard.total.failures.toLocaleString() }}<small>次</small></strong>
            </div>
            <div class="overview-health-row">
              <StatisticsTitle tag="span" :icon="dashboardIcons.models">{{ scope === 'org' ? '平台启用模型' : '本人可用模型' }}</StatisticsTitle>
              <strong v-if="health" class="overview-health-value">{{ health.models_enabled }}<small>/</small>{{ health.models_total }}</strong>
              <strong v-else class="overview-health-value">—</strong>
            </div>
            <div class="overview-health-row">
              <StatisticsTitle tag="span" :icon="dashboardIcons.keys">{{ scope === 'org' ? '组织启用 Key' : '本人启用 Key' }}</StatisticsTitle>
              <strong v-if="health" class="overview-health-value">{{ health.keys_enabled }}<small>把</small></strong>
              <strong v-else class="overview-health-value">—</strong>
            </div>
          </div>
        </section>
      </div>

      <OverviewRanking
        v-if="isOrgDashboard"
        class="overview-member-ranking"
        title="成员用量排行"
        members
        :rows="dashboard.userRows"
        :total-quota="dashboard.total.quota"
        :can-view-logs="canViewCallLogs"
        :user-names="userNames"
        :user-avatars="userAvatars"
        :loading="loading"
        :error="rangeError || error"
        @open-log="goLogs($event, false, true)"
      />

      <div class="overview-footnote">
        <Icon class="icon" icon="ant-design:safety-certificate-outlined" />
        <span>
          数据概览与调用日志按同一请求口径统计，重试不重复计入调用次数；金额与 Token 来自消费结算。当前有 {{ dashboard.total.missingCapture.toLocaleString() }} 次请求未采集到会话详情，仍计入调用统计。个人账户额度不随日期和模型筛选变化。
        </span>
        <button class="ay-link" @click="showMetricsHelp">
          查看指标说明<Icon class="icon" icon="ant-design:arrow-right-outlined" />
        </button>
      </div>

      <ConsoleDialog v-model:open="helpVisible" wrap-class-name="gateway-dialog" :title="helpDialogTitle" :width="560">
        <p>{{ helpDialogContent }}</p>
        <template #footer>
          <a-button @click="helpVisible = false">关闭</a-button>
        </template>
      </ConsoleDialog>
  </FrontScope>
</template>

<script lang="ts" setup>
  import { dashboardIcons } from './dashboardIcons';
  import StatisticsTitle from '@/components/basic/statistics-title/index.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import { computed, ref } from 'vue';
  import { useConversationLogNavigation } from '@/hooks/useConversationLogNavigation';
  import { Icon } from '@/components/basic/icon';
  import FrontScope from '@/components/basic/front-scope/index.vue';
  import DateRange from '@/components/basic/front-date-range/index.vue';
  import type { DashboardScope, DatePreset } from './aggregate';
  import { useDashboard } from './useDashboard';
  import OverviewTrendChart from './overview-trend-chart.vue';
  import OverviewRanking from './overview-ranking.vue';

  /** UI 结构与类名取自 front/src/views/DashboardView.vue，数据接入 web-2 */
  defineOptions({
    name: 'DashboardOverview',
  });

  const DIST_COLORS = ['#4a53f8', '#747cf8', '#a8adfb', 'var(--ui-success)', 'var(--ui-warning)'];

  const chartOptions = [
    { id: 'count', label: '调用次数' },
    { id: 'tokens', label: 'Token 用量' },
    { id: 'quota', label: '额度消耗' },
  ] as const;

  const {
    scope,
    preset,
    customStart,
    customEnd,
    model,
    chart,
    error,
    loading,
    hasData,
    rangeError,
    canViewOrg,
    data,
    trend,
    metrics,
    health,
    modelOptions,
    refresh,
    account,
    accountLoading,
    accountError,
    budget,
    refreshAccount,
    userNames,
    userAvatars,
  } = useDashboard();

  /* ---- 与原型模板中的变量名对齐，减少模板改动 ---- */
  const dashboard = data;
  const dashboardScope = scope;
  const dashboardModel = model;
  const dashboardChart = chart;
  const refreshDashboard = refresh;

  const dashboardDays = computed<DatePreset>({
    get: () => preset.value,
    set: (value) => {
      preset.value = value;
    },
  });
  const dashboardStart = customStart;
  const dashboardEnd = customEnd;

  const isOrgDashboard = computed(() => scope.value === 'org');

  const scopeOptions = computed<{ id: DashboardScope; label: string }[]>(() => [
    { id: 'self', label: '我的统计' },
    ...(canViewOrg.value ? [{ id: 'org' as const, label: '组织统计' }] : []),
  ]);

  const models = computed(() =>
    modelOptions.value.filter((item) => item.value !== 'all').map((item) => item.value),
  );

  const chartUnit = computed(() => {
    if (chart.value === 'quota') return '元';
    if (chart.value === 'tokens') return 'Token';
    return '次';
  });

  const chartMetricLabel = computed(() => {
    if (chart.value === 'quota') return '已结算平台额度（元）';
    if (chart.value === 'tokens') return '输入 + 输出 Token';
    return '请求次数';
  });

  const { canViewCallLogs: canViewSelfCallLogs, canViewOrganizationCallLogs, openCallLogs } = useConversationLogNavigation();
  const canViewCallLogs = computed(() => scope.value === 'org' ? canViewOrganizationCallLogs.value : canViewSelfCallLogs.value);
  const helpVisible = ref(false);
  const helpDialog = ref<'quota' | 'metrics'>('quota');
  const helpDialogTitle = computed(() => helpDialog.value === 'quota' ? '额度与 Token 的区别' : '使用指标说明');
  const helpDialogContent = computed(() => helpDialog.value === 'quota'
    ? '额度是管理员分配的人民币使用预算，Token 是模型处理的内容量。账户总额度按累计已用加当前余额计算，调整额度会改变总额；账户额度不受日期和模型筛选影响。'
    : '调用次数合并消费、错误和会话记录，按用户、API Key 和请求标识去重；重试计入尝试次数。同一请求以已采集的最终结果判定成败，无会话时依据消费或错误记录，证据不足则列为结果未完整记录。Token 和金额累计消费结算值，1 元 = 500000 原始额度。RPM / TPM 为所选自然日平均值，日期范围不限时长。调用列表包含未采集会话详情的请求，导出最多 5000 条。');
  function showQuotaHelp() {
    helpDialog.value = 'quota';
    helpVisible.value = true;
  }
  function showMetricsHelp() {
    helpDialog.value = 'metrics';
    helpVisible.value = true;
  }

  function goLogs(name: string, failures = false, member = false) {
    const query: Record<string, string> = { scope: scope.value };
    if (preset.value !== 'all' && (preset.value !== 'custom' || customStart.value || customEnd.value)) {
      query.start = dashboard.value.start;
      query.end = dashboard.value.end;
    }
    if (member) {
      if (name) query.platform_user_id = name;
      if (model.value !== 'all') query.model_name = model.value;
    } else if (name || model.value !== 'all') {
      query.model_name = name || model.value;
    }
    if (failures) query.result = 'failure';
    return openCallLogs(query);
  }

</script>

<style scoped>
@media (min-width: 761px) {
  .ay-console-columns > .ay-panel + .ay-panel { margin-top: 0; }
}
.overview-distribution-label { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.overview-distribution-marker { display: inline-block; flex: 0 0 8px; width: 8px; height: 8px; border-radius: 50%; }
.dashboard-overview { container-type: inline-size; }
.dashboard-overview .overview-usage-panel { margin-bottom: 24px; }
.dashboard-overview .overview-usage-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 28px 0; margin-top: 24px; }
.dashboard-overview .overview-usage-metric { min-width: 0; padding: 0 20px; border-left: 1px solid var(--ui-line); }
.dashboard-overview .overview-usage-metric:nth-child(4n + 1) { padding-left: 0; border-left: 0; }
.dashboard-overview .overview-usage-metric:nth-child(4n) { padding-right: 0; }
.dashboard-overview .overview-usage-metric > strong { display: block; margin-top: 12px; color: var(--ui-text); font-size: 28px; line-height: 36px; }
.dashboard-overview .overview-usage-metric > strong small { margin-left: 6px; color: var(--ui-muted); font: 400 12px/20px 'PingFang SC', 'Microsoft YaHei', sans-serif; }
.dashboard-overview .overview-details > .ay-panel + .ay-panel { margin-top: 0; }
@container (max-width: 480px) {
  .dashboard-overview .overview-usage-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dashboard-overview .overview-usage-metric:nth-child(odd) { padding-left: 0; border-left: 0; }
  .dashboard-overview .overview-usage-metric:nth-child(even) { padding-right: 0; padding-left: 16px; border-left: 1px solid var(--ui-line); }
}
.dashboard-overview .overview-chart-columns { display: grid; grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr); }
.dashboard-overview .overview-chart-columns > .ay-panel { min-width: 0; }
.dashboard-overview .overview-chart-columns > .ay-panel + .ay-panel { margin-top: 0; }
.dashboard-overview .overview-chart-columns .ay-panel-head { flex-wrap: wrap; gap: 12px; }
@media (max-width: 1100px) {
  .dashboard-overview .overview-chart-columns { grid-template-columns: minmax(0, 1fr); }
}
.dashboard-overview .overview-toolbar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 20px;
  margin-bottom: 24px;
  padding: 0;
  border: 0;
}
.dashboard-overview .overview-toolbar .overview-analysis-tabs {
  width: 100%;
  margin-bottom: 0;
}
.dashboard-overview .overview-filters { display: flex; align-items: center; justify-content: space-between; width: 100%; min-width: 0; gap: 12px 24px; flex-wrap: wrap; }
.dashboard-overview .overview-model-filter { width: 160px; max-width: 100%; flex: 0 0 auto; }
.dashboard-overview .overview-model-filter :deep(.console-select-field),
.dashboard-overview .overview-model-filter :deep(.console-control) { width: 100%; }
.dashboard-overview .overview-time-filters { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; min-width: 0; max-width: 100%; }
.dashboard-overview .overview-time-filters :deep(.date-filter) { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; min-width: 0; gap: 8px; }
.dashboard-overview .overview-health-row > .overview-health-value {
  display: inline-flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-text);
  font-family: var(--ui-number-font);
  font-size: 22px;
  font-weight: var(--ui-number-weight);
  line-height: 30px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dashboard-overview .overview-health-value > small {
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--ui-font-caption);
  font-weight: 400;
  line-height: 22px;
}
.dashboard-overview button.overview-health-value:hover { text-decoration: underline; }
.dashboard-overview button.overview-health-value:focus-visible {
  outline: 2px solid var(--ui-accent);
  outline-offset: 4px;
  border-radius: 4px;
}
@container (max-width: 760px) {
  .dashboard-overview .overview-time-filters { flex: 1 0 100%; justify-content: flex-start; margin-left: 0; }
  .dashboard-overview .overview-time-filters :deep(.date-filter) { justify-content: flex-start; }
}
@container (max-width: 420px) {
  .dashboard-overview .overview-toolbar { gap: 16px; }
  .dashboard-overview .overview-time-filters { align-items: flex-start; }
}
</style>
