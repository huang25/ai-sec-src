<template>
  <div ref="container" class="doc-line-chart">
    <svg
      class="doc-line-svg"
      :viewBox="`0 0 ${chart.width} ${chart.height}`"
      role="img"
      tabindex="0"
      :aria-label="chartSummary"
      :data-point-count="chart.points.length"
      @pointermove="hoverPoint"
      @pointerleave="active = null"
      @focus="active = chart.points.length ? 0 : null"
      @blur="active = null"
      @keydown="keyPoint"
    >
      <text class="doc-trend-unit" x="6" y="15">{{ unit }}</text>
      <g v-for="tick in chart.ticks" :key="tick.value">
        <line
          class="doc-trend-grid"
          :x1="chart.left"
          :x2="chart.width - chart.right"
          :y1="tick.y"
          :y2="tick.y"
        />
        <text class="doc-trend-y-label" :x="chart.left - 10" :y="tick.y + 4" text-anchor="end">
          {{ tick.value }}
        </text>
      </g>
      <path v-if="chart.points.length" class="doc-trend-line" :d="chart.path" />
      <template v-if="chart.points.length <= 60">
        <circle
          v-for="point in chart.points"
          :key="point.day"
          class="doc-trend-point"
          :cx="point.x"
          :cy="point.y"
          :r="chart.points.length === 1 ? 4 : 2"
        />
      </template>
      <text
        v-for="tick in chart.labels"
        :key="tick.day"
        class="doc-trend-x-label"
        :aria-label="tick.day"
        :x="tick.x"
        :y="chart.height - 10"
        text-anchor="middle"
      >
        {{ tick.text }}
      </text>
      <text
        v-if="!chart.total"
        class="doc-trend-empty"
        :x="chart.left + chart.plotWidth / 2"
        :y="chart.top + chart.plotHeight / 2"
        text-anchor="middle"
      >
        {{ chart.points.length ? '当前范围暂无可展示数据' : '暂无可展示数据' }}
      </text>
      <g v-if="activePoint" class="doc-trend-tooltip" pointer-events="none">
        <line
          class="doc-trend-guide"
          :x1="activePoint.x"
          :x2="activePoint.x"
          :y1="chart.top"
          :y2="chart.baseline"
        />
        <circle class="doc-trend-active" :cx="activePoint.x" :cy="activePoint.y" r="4" />
        <g :transform="`translate(${tooltip.x},${tooltip.y})`">
          <rect width="142" height="46" rx="6" />
          <text x="10" y="18">{{ activePoint.day }}</text>
          <text x="10" y="35">{{ label }} {{ activePoint.value }} {{ unit }}</text>
        </g>
      </g>
    </svg>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
  import { buildDocumentTrend } from '../document-trend';
  import type { TrendInput } from '../document-trend';

  /** 移植自 front/src/components/DocumentTrendChart.vue，纵轴字段泛化为 value */
  defineOptions({
    name: 'DocumentTrendChart',
  });

  const props = withDefaults(
    defineProps<{
      series?: TrendInput[];
      /** 纵轴单位，同时用于 tooltip */
      unit?: string;
      /** tooltip 里的指标名 */
      label?: string;
    }>(),
    {
      series: () => [],
      unit: '次',
      label: '数值',
    },
  );

  const container = ref<HTMLElement | null>(null);
  const width = ref(600);
  const height = ref(240);
  const active = ref<number | null>(null);

  const chart = computed(() =>
    buildDocumentTrend(props.series, { width: width.value, height: height.value }),
  );

  const activePoint = computed(() =>
    active.value === null ? null : (chart.value.points[active.value] ?? null),
  );

  const tooltip = computed(() => ({
    x: Math.max(2, Math.min(chart.value.width - 144, (activePoint.value?.x || 0) - 71)),
    y: Math.max(4, (activePoint.value?.y || 0) - 58),
  }));

  const chartSummary = computed(() => {
    const points = chart.value.points;
    if (!points.length) return `${props.label}趋势：暂无可展示数据`;
    return `${props.label}趋势：${points[0].day} 至 ${points[points.length - 1].day}，共 ${points.length} 个数据点，合计 ${chart.value.total} ${props.unit}。左右方向键逐点查看。`;
  });

  function hoverPoint(event: PointerEvent) {
    if (!chart.value.points.length) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * chart.value.width;
    active.value = Math.max(
      0,
      Math.min(
        chart.value.points.length - 1,
        Math.round(
          ((x - chart.value.left) / chart.value.plotWidth) *
            Math.max(0, chart.value.points.length - 1),
        ),
      ),
    );
  }

  function keyPoint(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    if (!chart.value.points.length) return;
    event.preventDefault();
    const last = chart.value.points.length - 1;
    active.value =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : active.value === null
            ? event.key === 'ArrowLeft'
              ? last
              : 0
            : Math.max(0, Math.min(last, active.value + (event.key === 'ArrowLeft' ? -1 : 1)));
  }

  let observer: ResizeObserver | undefined;

  onMounted(() => {
    const measure = () => {
      const rect = container.value?.getBoundingClientRect();
      if (rect?.width) {
        width.value = Math.round(rect.width);
        height.value = Math.max(220, Math.round(rect.height));
      }
    };
    measure();
    observer = new ResizeObserver(measure);
    if (container.value) observer.observe(container.value);
  });

  onUnmounted(() => observer?.disconnect());

  watch(
    () => props.series,
    () => {
      active.value = null;
    },
  );
</script>
