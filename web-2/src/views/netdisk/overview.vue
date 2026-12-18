<template>
  <div class="doc-space">
    <section id="file-center-panel" aria-label="团队概览">
      <div class="doc-unified-overview">
        <p v-if="error" class="error" role="alert">{{ error }}</p>

        <!-- 文件行为统计日期范围 -->
        <div class="doc-overview-toolbar doc-overview-date-controls">
          <FrontDateRange
            v-model="statDays"
            v-model:start="statStart"
            v-model:end="statEnd"
            label="文件行为统计"
          />
        </div>

        <!-- 资源规模 -->
        <section class="ay-stat-strip doc-stat-strip" aria-label="空间资源规模">
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.content">可访问文件</StatisticsTitle>
            <strong>{{ fileCount }}<small>份</small></strong>
            <span class="ay-stat-foot">团队文件总量</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.fields">文件占用</StatisticsTitle>
            <strong>{{ spaceText }}</strong>
            <span class="ay-stat-foot">团队文件合计</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.categories">可见目录</StatisticsTitle>
            <strong>{{ dirCount }}<small>个</small></strong>
            <span class="ay-stat-foot">团队文件目录</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.users">活跃成员</StatisticsTitle>
            <strong>{{ memberTotal }}<small>人</small></strong>
            <span class="ay-stat-foot">有操作记录的成员</span>
          </div>
        </section>

        <!-- 今日使用情况 -->
        <section
          class="ay-stat-strip doc-stat-strip doc-behavior-strip"
          aria-label="今日使用情况"
        >
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.statistics">浏览次数</StatisticsTitle>
            <strong>{{ behavior?.viewCount ?? 0 }}<small>次</small></strong>
            <span class="ay-stat-foot">所选日期</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.roles">浏览用户</StatisticsTitle>
            <strong>{{ behavior?.viewUsers ?? 0 }}<small>人</small></strong>
            <span class="ay-stat-foot">所选日期 · 去重</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.replace">上传次数</StatisticsTitle>
            <strong>{{ behavior?.uploadCount ?? 0 }}<small>次</small></strong>
            <span class="ay-stat-foot">所选日期</span>
          </div>
          <div class="ay-stat">
            <StatisticsTitle tag="span" class="ay-stat-label" :icon="cmsIcons.download">下载次数</StatisticsTitle>
            <strong>{{ behavior?.downloadCount ?? 0 }}<small>次</small></strong>
            <span class="ay-stat-foot">所选日期</span>
          </div>
        </section>

        <!-- 浏览趋势 + 文件访问排行 -->
        <div class="doc-overview-columns">
          <section class="ay-panel doc-overview-card">
            <div class="ay-panel-inner">
              <div class="doc-panel-heading">
                <div class="doc-panel-titles">
                  <StatisticsTitle :icon="cmsIcons.statistics">浏览趋势</StatisticsTitle>
                  <p class="muted">所选日期 · 按日汇总</p>
                </div>
              </div>
              <div class="doc-panel-content" style="height: 260px">
                <DocumentTrendChart :series="viewSeries" unit="次" label="浏览" />
              </div>
            </div>
          </section>

          <section class="ay-panel doc-overview-card">
            <div class="ay-panel-inner">
              <div class="doc-panel-heading">
                <div class="doc-panel-titles">
                  <StatisticsTitle :icon="cmsIcons.logs">文件访问排行</StatisticsTitle>
                  <p class="muted">所选日期 · 前 5 名</p>
                </div>
              </div>
              <ol class="doc-rank-list" aria-label="文件访问排行">
                <li v-for="(item, index) in ranking" :key="item.name">
                  <span class="doc-rank-index" :class="{ top: index < 3 }">{{ index + 1 }}</span>
                  <span class="doc-rank-name" :title="item.name">{{ item.name }}</span>
                  <span class="doc-rank-count">{{ item.count }} 次</span>
                </li>
                <li v-if="!ranking.length" class="empty">暂无浏览记录</li>
              </ol>
            </div>
          </section>
        </div>

        <!-- 成员使用统计 / 文件类型统计 -->
        <div class="doc-overview-columns doc-stat-table-columns">
          <section class="ay-panel doc-overview-card">
            <div class="ay-panel-inner">
              <div class="doc-panel-heading">
                <div class="doc-panel-titles">
                  <StatisticsTitle :icon="cmsIcons.users">成员使用统计</StatisticsTitle>
                  <p class="muted">所选日期 · 共 {{ memberTotal }} 人</p>
                </div>
                <div class="doc-stat-controls">
                  <ConsoleSearch
                    v-model="memberKeyword"
                    class="doc-stat-search"
                    placeholder="搜索成员"
                    aria-label="搜索成员"
                    @keyup.enter="searchMembers"
                    @clear="searchMembers"
                  />
                  <button class="ay-link" type="button" @click="searchMembers">搜索</button>
                </div>
              </div>
              <div class="table-scroll">
                <table class="ay-table doc-overview-table">
                  <thead>
                    <tr><th>成员</th><th>上传</th><th>下载</th><th>浏览</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in members" :key="row.operatorName">
                      <td>{{ row.operatorName }}</td>
                      <td class="stat-number">{{ row.upload }}</td>
                      <td class="stat-number">{{ row.download }}</td>
                      <td class="stat-number">{{ row.view }}</td>
                    </tr>
                    <tr v-if="!members.length">
                      <td colspan="4" class="empty">
                        {{ memberLoading ? '加载中…' : '暂无成员操作记录' }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <FrontPager
                class="doc-pager"
                v-model="memberPage"
                v-model:size="memberPageSize"
                :total="memberTotal"
                :size-options="[5, 10, 20, 50]"
                label="成员操作"
                @change="goMemberPage"
              />
            </div>
          </section>

          <section class="ay-panel doc-overview-card">
            <div class="ay-panel-inner">
              <div class="doc-panel-heading">
                <div class="doc-panel-titles">
                  <StatisticsTitle :icon="cmsIcons.categories">文件类型统计</StatisticsTitle>
                  <p class="muted">按类型汇总 · 共 {{ typeTotal }} 类</p>
                </div>
                <div class="doc-stat-controls">
                  <ConsoleSearch
                    v-model="typeKeyword"
                    class="doc-stat-search"
                    placeholder="搜索文件类型"
                    aria-label="搜索文件类型"
                    @keyup.enter="searchTypes"
                    @clear="searchTypes"
                  />
                  <button class="ay-link" type="button" @click="searchTypes">搜索</button>
                </div>
              </div>
              <div class="table-scroll">
                <table class="ay-table doc-overview-table">
                  <thead>
                    <tr><th>类型</th><th>数量</th><th>占用</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in types" :key="row.type">
                      <td>{{ row.type || '无扩展名' }}</td>
                      <td class="stat-number">{{ row.count }}</td>
                      <td class="stat-number">{{ formatSizeUnits(row.size) }}</td>
                    </tr>
                    <tr v-if="!types.length">
                      <td colspan="3" class="empty">
                        {{ typeLoading ? '加载中…' : '暂无文件类型数据' }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <FrontPager
                class="doc-pager"
                v-model="typePage"
                v-model:size="typePageSize"
                :total="typeTotal"
                :size-options="[5, 10, 20, 50]"
                label="文件类型"
                @change="goTypePage"
              />
            </div>
          </section>
        </div>

        <!-- 文件操作记录 -->
        <section class="ay-panel">
          <div class="ay-panel-inner">
            <div class="doc-panel-heading doc-overview-toolbar">
              <div class="doc-panel-titles">
                <StatisticsTitle :icon="cmsIcons.logs">
                  文件操作记录 <span class="badge">{{ opTotal }} 条</span>
                </StatisticsTitle>
                <p class="muted">按时间倒序，支持按时间范围与成员筛选。</p>
              </div>
              <div class="doc-overview-date-controls">
                <ConsoleSearch
                  v-model="opKeyword"
                  class="doc-stat-search"
                  placeholder="搜索成员"
                  aria-label="搜索操作成员"
                  @keyup.enter="searchOps"
                    @clear="searchOps"
                />
                <FrontDateRange
                  model-value="custom"
                  :presets="false"
                  v-model:start="opStart"
                  v-model:end="opEnd"
                  label="操作记录"
                />
                <button class="ay-link" type="button" @click="searchOps">搜索</button>
              </div>
            </div>
            <div class="table-scroll">
              <table class="ay-table doc-overview-operation-table">
                <thead>
                  <tr><th>时间</th><th>用户</th><th>操作</th><th>对象</th></tr>
                </thead>
                <tbody>
                  <tr v-for="row in ops" :key="row.id">
                    <td>{{ formatTime(row.createdAt) }}</td>
                    <td>{{ row.operatorName || '—' }}</td>
                    <td>{{ actionLabel(row.action) }}</td>
                    <td class="doc-wrap">{{ row.targetName || '—' }}</td>
                  </tr>
                  <tr v-if="!ops.length">
                    <td colspan="4" class="empty">
                      {{ opLoading ? '加载中…' : '当前范围暂无操作记录' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <FrontPager
                class="doc-pager"
                v-model="opPage"
                v-model:size="opPageSize"
                :total="opTotal"
                :size-options="[5, 10, 20, 50]"
                label="操作记录"
                @change="goOpPage"
              />
          </div>
        </section>
      </div>
    </section>
  </div>
</template>

<script lang="ts" setup>
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { cmsIcons } from '@/assets/icons/cms-dashboard';
  import StatisticsTitle from '@/components/basic/statistics-title/index.vue';
  import { computed, onMounted, ref, watch } from 'vue';
  import { Api } from '@/api/';
  import FrontDateRange from '@/components/basic/front-date-range/index.vue';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { formatSizeUnits } from '@/utils';
  import { formatToDateTime } from '@/utils/dateUtil';
  import DocumentTrendChart from './components/document-trend-chart.vue';

  /**
   * 团队概览
   *
   * 数据来源：
   * - 容量/文件数：netDiskOverviewSpace（对象存储聚合）
   * - 浏览/上传/下载、浏览趋势、访问排行、成员统计：netDiskOverview*（操作日志聚合）
   * - 文件类型统计：netDiskOverviewTypeStats（文件元数据表）
   * - 操作记录：netDiskOverviewOperations（全团队文件记录，分页 + 时间 + 成员筛选）
   */
  defineOptions({
    name: 'NetDiskOverview',
  });


  const space = ref<API.OverviewSpaceInfo | null>(null);
  const behavior = ref<API.ViewBehaviorInfo | null>(null);

  /** 文件行为统计的日期范围（顶部日期选择） */
  const statDays = ref<number | string>('all');
  const statStart = ref('');
  const statEnd = ref('');
  const trend = ref<API.ViewTrendItem[]>([]);
  const ranking = ref<API.FileRankingItem[]>([]);
  const dirCount = ref(0);
  const error = ref('');

  const members = ref<API.MemberStatItem[]>([]);
  const memberTotal = ref(0);
  const memberPage = ref(1);
  const memberPageSize = ref(5);
  const memberKeyword = ref('');
  const memberLoading = ref(false);

  const types = ref<API.TypeStatItem[]>([]);
  const typeTotal = ref(0);
  const typePage = ref(1);
  const typePageSize = ref(5);
  const typeKeyword = ref('');
  const typeLoading = ref(false);

  const ops = ref<Pick<API.OperationLogInfo, 'id' | 'createdAt' | 'operatorName' | 'action' | 'targetName'>[]>([]);
  const opTotal = ref(0);
  const opPage = ref(1);
  const opPageSize = ref(5);
  const opKeyword = ref('');
  const opLoading = ref(false);
  const opStart = ref('');
  const opEnd = ref('');

  const fileCount = computed(() => (space.value?.fileSize ?? 0).toLocaleString());
  const spaceText = computed(() => (space.value ? formatSizeUnits(space.value.spaceSize) : '—'));
  const viewSeries = computed(() => trend.value.map(item => ({ day: item.date, value: item.count })));

  const memberMaxPage = computed(() => Math.max(Math.ceil(memberTotal.value / memberPageSize.value), 1));
  const typeMaxPage = computed(() => Math.max(Math.ceil(typeTotal.value / typePageSize.value), 1));
  const opMaxPage = computed(() => Math.max(Math.ceil(opTotal.value / opPageSize.value), 1));

  /** 操作动作枚举 → 中文 */
  const ACTION_LABELS: Record<string, string> = {
    upload: '上传',
    download: '下载',
    view: '浏览',
    edit: '编辑',
    mkdir: '新建文件夹',
    delete: '删除',
    copy: '复制',
    cut: '移动',
    rename: '重命名',
    review: '审核',
    create: '新建',
    update: '更新',
  };

  function actionLabel(action?: string) {
    if (!action) return '—';
    return ACTION_LABELS[action] || action;
  }

  function formatTime(time?: string) {
    return time ? formatToDateTime(time) : '—';
  }

  async function loadSpace() {
    try {
      space.value = await Api.netDiskOverview.netDiskOverviewSpace();
    } catch (e: any) {
      error.value = e?.message || '空间统计加载失败';
      space.value = null;
    }
  }

  async function loadBehavior() {
    try {
      behavior.value = await Api.netDiskOverview.netDiskOverviewBehavior({
        start: statStart.value || undefined,
        end: statEnd.value || undefined,
      });
    } catch {
      behavior.value = null;
    }
  }

  async function loadTrend() {
    try {
      const res = await Api.netDiskOverview.netDiskOverviewViewTrend({
        start: statStart.value || undefined,
        end: statEnd.value || undefined,
      });
      trend.value = res.items ?? [];
    } catch {
      trend.value = [];
    }
  }

  async function loadRanking() {
    try {
      ranking.value =
        (await Api.netDiskOverview.netDiskOverviewFileRanking({
          start: statStart.value || undefined,
          end: statEnd.value || undefined,
          limit: 5,
        })) ?? [];
    } catch {
      ranking.value = [];
    }
  }

  async function loadDirCount() {
    try {
      const tree = await Api.netDiskManage.netDiskManageFolderTree();
      let count = 0;
      const walk = (nodes: API.FolderTreeNode[]) => {
        for (const node of nodes) {
          count += 1;
          if (node.children) walk(node.children);
        }
      };
      walk(tree ?? []);
      dirCount.value = count;
    } catch {
      dirCount.value = 0;
    }
  }

  async function loadMembers() {
    memberLoading.value = true;
    try {
      const res = await Api.netDiskOverview.netDiskOverviewMemberStats({
        page: memberPage.value,
        pageSize: memberPageSize.value,
        keyword: memberKeyword.value.trim() || undefined,
        start: statStart.value || undefined,
        end: statEnd.value || undefined,
      });
      members.value = res.items ?? [];
      memberTotal.value = res.total ?? 0;
    } catch {
      members.value = [];
      memberTotal.value = 0;
    } finally {
      memberLoading.value = false;
    }
  }

  async function loadTypes() {
    typeLoading.value = true;
    try {
      const res = await Api.netDiskOverview.netDiskOverviewTypeStats({
        page: typePage.value,
        pageSize: typePageSize.value,
        keyword: typeKeyword.value.trim() || undefined,
      });
      types.value = res.items ?? [];
      typeTotal.value = res.total ?? 0;
    } catch {
      types.value = [];
      typeTotal.value = 0;
    } finally {
      typeLoading.value = false;
    }
  }

  async function loadOps() {
    opLoading.value = true;
    try {
      const res = await Api.netDiskOverview.netDiskOverviewOperations({
        page: opPage.value,
        pageSize: opPageSize.value,
        keyword: opKeyword.value.trim() || undefined,
        start: opStart.value || undefined,
        end: opEnd.value || undefined,
      });
      ops.value = res.items ?? [];
      opTotal.value = res.meta?.totalItems ?? ops.value.length;
    } catch {
      ops.value = [];
      opTotal.value = 0;
    } finally {
      opLoading.value = false;
    }
  }

  function searchMembers() {
    memberPage.value = 1;
    loadMembers();
  }

  function goMemberPage(next: number) {
    memberPage.value = Math.min(Math.max(next, 1), memberMaxPage.value);
    loadMembers();
  }

  function searchTypes() {
    typePage.value = 1;
    loadTypes();
  }

  function goTypePage(next: number) {
    typePage.value = Math.min(Math.max(next, 1), typeMaxPage.value);
    loadTypes();
  }

  function searchOps() {
    opPage.value = 1;
    loadOps();
  }

  function goOpPage(next: number) {
    opPage.value = Math.min(Math.max(next, 1), opMaxPage.value);
    loadOps();
  }

  watch([statStart, statEnd], () => {
    memberPage.value = 1;
    loadBehavior();
    loadTrend();
    loadRanking();
    loadMembers();
  });

  watch([opStart, opEnd], () => {
    opPage.value = 1;
    loadOps();
  });

  onMounted(() => {
    loadSpace();
    loadBehavior();
    loadTrend();
    loadRanking();
    loadDirCount();
    loadMembers();
    loadTypes();
    loadOps();
  });
</script>

<style lang="less">
  .ay-scope .console-v02 {
    .doc-unified-overview { container-type: inline-size; }
    @container (max-width: 720px) {
      .doc-unified-overview .doc-stat-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 20px; }
      .doc-unified-overview .doc-stat-strip .ay-stat { border-left: 1px solid var(--ui-line); }
      .doc-unified-overview .doc-stat-strip .ay-stat:nth-child(odd) { border-left: 0; }
    }
    .doc-stat-controls {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .doc-stat-search {
      width: 150px;
      min-width: 150px;
      max-width: 100%;
    }

    .doc-rank-list {
      margin: 4px 0 0;
      padding: 0;
      list-style: none;
      display: grid;
      gap: 10px;

      li {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 10px;
        border: 1px solid #eef2f8;
        border-radius: 10px;
      }

      .empty {
        justify-content: center;
        color: var(--ay-muted);
        border-style: dashed;
      }
    }

    .doc-rank-index {
      flex: none;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: #eef2f8;
      color: var(--ay-muted);
      font-size: 12px;
      line-height: 22px;
      text-align: center;

      &.top {
        background: #edf3ff;
        color: var(--ui-accent);
        font-weight: 600;
      }
    }

    .doc-rank-name {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .doc-rank-count {
      flex: none;
      color: var(--ay-muted);
      font-size: 12px;
    }

    .doc-pager {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: 10px;
      color: var(--ay-muted);
      font-size: 13px;

      > div {
        display: flex;
        align-items: center;
        gap: 12px;
      }
    }

    .doc-overview-date-controls {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .doc-unified-overview > .doc-overview-date-controls {
      justify-content: flex-start;
    }
  }
</style>
