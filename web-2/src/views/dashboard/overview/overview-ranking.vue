<template>
  <section class="ay-panel overview-ranking" :aria-label="title">
    <div class="ay-panel-inner">
      <div class="ay-panel-head">
        <StatisticsTitle :icon="dashboardIcons.ranking">{{ title }}</StatisticsTitle>
        <span class="overview-meta">按额度消耗排序</span>
      </div>
      <div ref="scroll" class="ay-table-wrap overview-rank-scroll" tabindex="0" role="region" :aria-label="`${title}，可横向滚动`" :aria-busy="loading">
        <table class="ay-table">
          <thead><tr><th>{{ members ? '组织成员' : '模型名称' }}</th><th>调用次数</th><th>Token 用量（Token）</th><th>额度消耗（元）</th><th>{{ members ? '用量占比' : '成功率' }}</th></tr></thead>
          <tbody>
            <tr v-for="row in pageRows" :key="row.name">
              <td>
                <div :class="{ 'overview-member-identity': members }">
                  <img v-if="members" class="overview-member-avatar" :src="getAvatarUrl(userAvatars?.get(row.name))" :alt="`${displayName(row.name)}的头像`" @error="avatarError" />
                  <button v-if="canViewLogs" class="ay-link ay-model-name" type="button" :title="displayName(row.name)" @click="$emit('open-log', row.name)">{{ displayName(row.name) }}</button>
                  <span v-else class="ay-model-name" :title="displayName(row.name)">{{ displayName(row.name) }}</span>
                </div>
              </td>
              <td class="stat-number">{{ row.count.toLocaleString() }}</td>
              <td class="stat-number">{{ compactNumber(row.tokens) }}</td>
              <td class="stat-number">{{ formatMoney(row.quota) }}</td>
              <td>
                <span v-if="members" class="stat-number">{{ totalQuota ? (row.quota / totalQuota * 100).toFixed(1) : '0' }}%</span>
                <span v-else class="rank-success-rate stat-number" :class="successRateClass(row.successRate)">{{ row.successRate === null ? '—' : `${row.successRate.toFixed(2)}%` }}</span>
              </td>
            </tr>
            <tr v-if="!pageRows.length"><td colspan="5">{{ loading ? '\u00a0' : error ? '统计暂不可用，请重试或调整筛选' : '当前范围暂无统计数据' }}</td></tr>
          </tbody>
        </table>
      </div>
      <FrontPager :model-value="page" :size="size" :total="rows.length" :label="title" @update:model-value="page = $event" @update:size="size = $event" />
    </div>
  </section>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue';
  import StatisticsTitle from '@/components/basic/statistics-title/index.vue';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { defaultAvatar, getAvatarUrl } from '@/utils/avatar';
  import { compactNumber, formatMoney } from './aggregate';
  import type { DashboardGroupRow } from './aggregate';
  import { dashboardIcons } from './dashboardIcons';
  import { successRateClass } from './success-rate';

  const props = defineProps<{
    title: string;
    rows: DashboardGroupRow[];
    totalQuota: number;
    members?: boolean;
    canViewLogs: boolean;
    userNames?: Map<string, string>;
    userAvatars?: Map<string, string | undefined>;
    loading: boolean;
    error?: string;
  }>();
  defineEmits<{ (e: 'open-log', name: string): void }>();
  const page = ref(1);
  const size = ref(10);
  const scroll = ref<HTMLElement>();
  const pageRows = computed(() => props.rows.slice((page.value - 1) * size.value, page.value * size.value));
  const displayName = (name: string) => props.members ? `${props.userNames?.get(name) || '用户'} #${name}` : name;
  function avatarError(event: Event) {
    const img = event.target as HTMLImageElement;
    if (img.getAttribute('src') !== defaultAvatar) img.src = defaultAvatar;
  }
  watch([() => props.rows, size], () => { page.value = 1; scroll.value?.scrollTo({ top: 0 }); });
  watch(page, () => scroll.value?.scrollTo({ top: 0 }));
</script>

<style scoped>
  .overview-rank-scroll { overflow-x: auto; }
  .overview-rank-scroll .ay-table { min-width: 680px; }
  .overview-rank-scroll .ay-table td:first-child { overflow-wrap: anywhere; }
  .overview-member-identity { display: flex; align-items: center; gap: 8px; max-width: 240px; }
  .overview-member-identity .ay-model-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .overview-member-avatar { display: block; flex: 0 0 32px; width: 32px; height: 32px; border-radius: 50%; object-fit: cover; }
  .rank-success-rate { white-space: nowrap; }
  .rate-high { color: var(--ui-success); }
  .rate-good { color: var(--ui-accent); }
  .rate-fair { color: var(--ui-warning); }
  .rate-low { color: var(--ui-danger); }
  .rate-unknown { color: var(--ui-placeholder); }
</style>
