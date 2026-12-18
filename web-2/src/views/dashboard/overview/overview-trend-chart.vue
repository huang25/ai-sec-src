<template>
  <div ref="container" class="overview-trend-chart" @scroll.passive="handleScroll">
    <div class="overview-trend-inner" :style="{ width: `${chart.width}px` }">
      <svg
        class="overview-trend-svg"
        :viewBox="`0 0 ${chart.width} ${chart.height}`"
        role="img"
        tabindex="0"
        :aria-label="summary"
        @pointermove="hoverPoint"
        @pointerleave="clearHover"
        @focus="active = chart.points.length ? 0 : null"
        @blur="clearHover"
        @keydown="keyPoint"
      >
        <defs>
          <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
            <stop stop-color="var(--ui-accent)" stop-opacity=".2" />
            <stop offset="1" stop-color="var(--ui-accent)" stop-opacity=".02" />
          </linearGradient>
        </defs>
        <g v-for="tick in chart.ticks" :key="tick.value" class="overview-trend-grid">
          <line :x1="chart.left" :x2="chart.width - chart.right" :y1="tick.y" :y2="tick.y" />
        </g>
        <g class="overview-trend-series" aria-hidden="true">
          <template v-if="chart.points.length > 1">
            <path :d="areaPath" :fill="`url(#${gradientId})`" />
            <path :d="chart.path" class="overview-trend-line" />
          </template>
          <rect v-else-if="chart.points.length" :x="chart.points[0].x - 20" :y="chart.points[0].y" width="40" :height="chart.baseline - chart.points[0].y" fill="var(--ui-accent)" rx="3" />
          <circle v-for="point in chart.points" :key="point.day" :cx="point.x" :cy="point.y" r="3.5" class="overview-trend-point" />
        </g>
        <text v-for="label in chart.labels" :key="label.day" :x="label.x" :y="chart.height - 10" text-anchor="middle">{{ label.day.slice(5).replace('-', '/') }}</text>
        <text v-if="!chart.total" :x="chart.left + chart.plotWidth / 2" :y="chart.top + chart.plotHeight / 2" text-anchor="middle">当前范围暂无数据</text>
        <g v-if="activePoint" class="overview-trend-active" aria-hidden="true" pointer-events="none">
          <line :x1="activePoint.x" :x2="activePoint.x" :y1="chart.top" :y2="chart.baseline" />
          <circle :cx="activePoint.x" :cy="activePoint.y" r="10" fill="var(--ui-accent)" opacity=".15" />
          <circle :cx="activePoint.x" :cy="activePoint.y" r="6" fill="var(--ui-accent)" stroke="#fff" stroke-width="2.5" />
        </g>
      </svg>
      <svg
        class="overview-trend-y-axis"
        :class="{ scrolled: scrollLeft > 0 }"
        :style="{ width: `${chart.left}px` }"
        :viewBox="`0 0 ${chart.left} ${chart.height}`"
        aria-hidden="true"
      >
        <text v-for="tick in chart.ticks" :key="tick.value" x="0" :y="tick.y + 4">{{ compactNumber(tick.value) }}</text>
      </svg>
      <div v-if="activePoint" class="overview-trend-tooltip" :style="{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }" aria-hidden="true">
        <span>{{ activePoint.day }}</span>
        <strong class="stat-number">{{ valueText(activePoint.value) }} <small>{{ unit }}</small></strong>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
  import { useResizeObserver } from '@vueuse/core';
  import { buildDocumentTrend } from '@/views/netdisk/document-trend';
  import { compactNumber } from './aggregate';
  import type { DashboardChartKey, DashboardSeriesPoint } from './aggregate';

  const props = defineProps<{ series: DashboardSeriesPoint[]; metric: DashboardChartKey; unit: string; label: string }>();
  const container = ref<HTMLElement>();
  const width = ref(600);
  const scrollLeft = ref(0);
  const active = ref<number | null>(null);
  const gradientId = `overview-trend-${useId()}`;
  useResizeObserver(container, entries => {
    const next = Math.round(entries[0]?.contentRect.width || 0);
    if (next > 0 && next !== width.value) width.value = next;
  });
  const chart = computed(() => {
    const maximum = Math.max(...props.series.map(point => point.value), 0);
    const minStep = props.metric === 'quota' && maximum > 0 && maximum < 4 ? 10 ** Math.floor(Math.log10(maximum / 4)) : 1;
    const chartWidth = Math.max(width.value, props.series.length > 30 ? (props.series.length - 1) * 26 + 60 : 0);
    return buildDocumentTrend(props.series.map(point => ({ day: point.date, value: point.value })), { width: chartWidth, height: 240, minStep, maxLabels: Math.max(8, Math.floor(chartWidth / 100)) });
  });
  const areaPath = computed(() => {
    const points = chart.value.points;
    return points.length ? `${chart.value.path} L${points[points.length - 1].x},${chart.value.baseline} L${points[0].x},${chart.value.baseline} Z` : '';
  });
  const activePoint = computed(() => active.value === null ? null : chart.value.points[active.value] || null);
  const tooltip = computed(() => ({
    x: Math.max(scrollLeft.value + chart.value.left + 8, Math.min(scrollLeft.value + width.value - 192, (activePoint.value?.x || 0) - 94)),
    y: Math.max(4, (activePoint.value?.y || 0) - 64),
  }));
  const valueText = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: props.metric === 'quota' ? 6 : 0 });
  const summary = computed(() => activePoint.value
    ? `${activePoint.value.day}，${props.label} ${valueText(activePoint.value.value)} ${props.unit}`
    : `${props.label}趋势，${props.series[0]?.date || '暂无数据'} 至 ${props.series[props.series.length - 1]?.date || ''}。左右方向键逐日查看。`);

  function handleScroll(event: Event) {
    scrollLeft.value = (event.currentTarget as HTMLElement).scrollLeft;
  }

  let frame = 0;
  let pointerX = 0;
  let hoverSvg: SVGSVGElement | null = null;
  function hoverPoint(event: PointerEvent) {
    pointerX = event.clientX;
    hoverSvg = event.currentTarget as SVGSVGElement;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!hoverSvg || !chart.value.points.length) return;
      const box = hoverSvg.getBoundingClientRect();
      const x = (pointerX - box.left) / box.width * chart.value.width;
      const index = Math.max(0, Math.min(chart.value.points.length - 1, Math.round((x - chart.value.left) / chart.value.plotWidth * (chart.value.points.length - 1))));
      if (active.value !== index) active.value = index;
    });
  }
  function clearHover() {
    cancelAnimationFrame(frame);
    frame = 0;
    active.value = null;
  }
  function keyPoint(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !chart.value.points.length) return;
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    const last = chart.value.points.length - 1;
    active.value = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : Math.max(0, Math.min(last, (active.value ?? (event.key === 'ArrowLeft' ? last + 1 : -1)) + (event.key === 'ArrowLeft' ? -1 : 1)));
    const point = chart.value.points[active.value];
    if (container.value && point) {
      const left = container.value.scrollLeft;
      if (point.x < left + 24 || point.x > left + width.value - 24)
        container.value.scrollLeft = Math.max(0, point.x - width.value / 2);
    }
  }
  watch([() => props.series, width], async () => {
    clearHover();
    await nextTick();
    if (container.value) {
      container.value.scrollLeft = container.value.scrollWidth - container.value.clientWidth;
      scrollLeft.value = container.value.scrollLeft;
    }
  }, { immediate: true, flush: 'post' });
  onBeforeUnmount(clearHover);
</script>

<style scoped>
  .overview-trend-chart { position: relative; width: 100%; min-width: 0; overflow-x: auto; overflow-y: hidden; }
  .overview-trend-inner { position: relative; height: 240px; min-width: 100%; }
  .overview-trend-svg { display: block; width: 100%; height: 240px; overflow: visible; }
  .overview-trend-y-axis { position: sticky; left: 0; z-index: 2; display: block; height: 240px; margin-top: -240px; background: var(--ui-surface, #fff); pointer-events: none; }
  .overview-trend-y-axis.scrolled { box-shadow: 5px 0 8px -5px rgb(38 38 70 / 20%); }
  .overview-trend-svg text, .overview-trend-y-axis text { font-size: 12px; fill: var(--ui-muted); }
  .overview-trend-svg:focus-visible { outline: 2px solid var(--ui-accent); outline-offset: 2px; border-radius: 4px; }
  .overview-trend-grid line { stroke: var(--ui-line); stroke-dasharray: 3 5; }
  .overview-trend-line { fill: none; stroke: var(--ui-accent); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .overview-trend-point { fill: var(--ui-accent); stroke: #fff; stroke-width: 1.5; }
  .overview-trend-active line { stroke: var(--ui-accent); stroke-opacity: .35; stroke-dasharray: 3 4; }
  .overview-trend-tooltip { position: absolute; z-index: 1; width: 188px; padding: 8px 12px; border: 1px solid var(--ui-line); border-radius: 8px; background: #fff; box-shadow: 0 4px 16px #26264614; pointer-events: none; }
  .overview-trend-tooltip > span { display: block; color: var(--ui-muted); font-size: 12px; line-height: 18px; }
  .overview-trend-tooltip strong { display: block; color: var(--ui-text); font-size: 14px; line-height: 22px; }
  .overview-trend-tooltip small { color: var(--ui-secondary); font-size: 12px; font-weight: 400; }
</style>
