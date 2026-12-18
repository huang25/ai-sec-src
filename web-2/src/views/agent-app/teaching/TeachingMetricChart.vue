<script setup lang="ts">
import { computed, ref } from 'vue'

interface SeriesValue { x: number; y: number }
interface Series { name: string; values: (number | SeriesValue)[] }

const props = defineProps({
  type: { type: String, default: 'line' },
  title: String,
  labels: { type: Array as () => string[], default: () => [] },
  series: { type: Array as () => Series[], default: () => [] },
  xLabel: String,
  yLabel: String,
  max: Number,
  caption: String,
  stacked: Boolean,
})

const hidden = ref<number[]>([])
const tableOpen = ref(false)

const color = (i: number) => ['#6588eb', 'var(--ui-danger)', 'var(--ui-success)', '#b38bdd', 'var(--ui-warning)', '#8ab5e3'][i % 6]

const indexed = computed(() =>
  props.series.map((s, i) => ({
    ...s,
    color: i < 6 ? color(i) : `hsl(${(i * 137.5) % 360} 55% 52%)`,
    index: i,
  })),
)
const shown = computed(() => indexed.value.filter((s) => !hidden.value.includes(s.index)))
const numbers = computed(() =>
  shown.value.flatMap((s) => s.values.map((v) => (typeof v === 'object' ? (v as SeriesValue).y : v))),
)
const cap = computed(() => props.max || Math.max(1, ...numbers.value) * 1.12)
const xCap = computed(() =>
  Math.max(1, ...shown.value.flatMap((s) => s.values.map((v, i) => (typeof v === 'object' ? (v as SeriesValue).x : i)))),
)
const labelsCount = computed(() =>
  Math.max(1, props.labels.length, ...shown.value.map((s) => s.values.length)),
)

const point = (i: number, n: number, r = 110) => ({
  x: 300 + Math.sin((i * 2 * Math.PI) / n) * r,
  y: 155 - Math.cos((i * 2 * Math.PI) / n) * r,
})

const polygon = (values: (number | SeriesValue)[], scale = 1) =>
  values.map((v, i) => {
    const numVal = typeof v === 'object' ? (v as SeriesValue).y : v
    const p = point(i, values.length, ((110 * numVal) / cap.value) * scale)
    return `${p.x},${p.y}`
  }).join(' ')

const gridPolygon = (f: number) =>
  Array.from({ length: props.labels.length }, (_, i) => {
    const p = point(i, props.labels.length, 110 * f)
    return `${p.x},${p.y}`
  }).join(' ')

function path(s: Series & { color: string; index: number }) {
  return s.values.map((v, i) => {
    const x = typeof v === 'object' ? (v as SeriesValue).x : i
    const y = typeof v === 'object' ? (v as SeriesValue).y : v
    return `${i ? 'L' : 'M'}${55 + (x / xCap.value) * 500},${275 - (y / cap.value) * 230}`
  }).join(' ')
}

function toggle(i: number) {
  hidden.value = hidden.value.includes(i) ? hidden.value.filter((v) => v !== i) : [...hidden.value, i]
}

const donutTotal = computed(() => (shown.value[0]?.values as number[] | undefined)?.reduce((a: number, b: number) => a + b, 0) || 1)

function ringOffset(i: number) {
  const values = (shown.value[0]?.values || []) as number[]
  const before = values.slice(0, i).reduce((a, b) => a + b, 0)
  return (-before / donutTotal.value) * 565.49
}

const stackedCap = computed(() =>
  Math.max(1, ...props.labels.map((_, i) => shown.value.reduce((a, s) => a + ((s.values[i] as number) || 0), 0))) * 1.12,
)

function bar(v: number, i: number, j: number) {
  const group = 500 / labelsCount.value
  const width = props.stacked ? Math.min(group * 0.55, 42) : Math.min((group * 0.7) / Math.max(1, shown.value.length), 42)
  const top = props.stacked ? shown.value.slice(0, j).reduce((a, s) => a + ((s.values[i] as number) || 0), 0) : 0
  const scale = props.stacked ? stackedCap.value : cap.value
  return {
    x: 55 + i * group + group * 0.15 + (props.stacked ? 0 : j * width),
    y: 275 - ((v + top) / scale) * 230,
    width,
    height: (v / scale) * 230,
  }
}
</script>

<template>
  <figure class="teach-metric-chart" :aria-label="title">
    <figcaption>
      <strong>{{ title }}</strong><button class="teach-link" @click="tableOpen = !tableOpen" :aria-expanded="tableOpen">
        {{ tableOpen ? '收起数据' : '查看数据' }}
      </button>
    </figcaption>
    <svg v-if="shown.length" :viewBox="['radar', 'donut'].includes(type) ? '100 0 400 330' : '0 0 600 330'" role="img" :aria-label="title + '（演示数据）'">
      <template v-if="type === 'radar'">
        <polygon v-for="f in [0.2, 0.4, 0.6, 0.8, 1]" :key="f" :points="gridPolygon(f)" fill="none" stroke="#e1e6f0" />
        <g v-for="(label, i) in labels" :key="label">
          <line x1="300" y1="155" :x2="point(i, labels.length).x" :y2="point(i, labels.length).y" stroke="#e1e6f0" />
          <text :x="point(i, labels.length, 135).x" :y="point(i, labels.length, 135).y + 4" text-anchor="middle">{{ label }}</text>
        </g>
        <polygon v-for="s in shown" :key="s.index" :points="polygon(s.values)" :fill="s.color" fill-opacity=".10" :stroke="s.color" stroke-width="2">
          <title>{{ s.name }}：{{ s.values.join(' / ') }}</title>
        </polygon>
      </template>
      <template v-else-if="type === 'rt'">
        <polygon points="65,275 300,40 535,275" fill="#dfeae5" />
        <polygon points="65,275 205,135 205,275" fill="var(--ui-danger)" />
        <polygon points="205,135 300,40 395,135 395,180 205,180" fill="var(--ui-success)" />
        <polygon points="205,180 395,180 395,275 205,275" fill="#819be6" />
        <polygon points="395,135 535,275 395,275" fill="var(--ui-warning)" />
        <text x="300" y="130" text-anchor="middle">对话型</text>
        <text x="300" y="235" text-anchor="middle">混合型</text>
        <text x="155" y="250" text-anchor="middle">练习型</text>
        <text x="445" y="250" text-anchor="middle">讲授型</text>
        <line x1="65" y1="275" x2="535" y2="275" stroke="#bdc8dc" />
        <text x="300" y="312" text-anchor="middle">Rt · 教师行为占有率</text>
        <text x="20" y="145">Ch</text>
        <text x="65" y="292">0</text>
        <text x="530" y="292">1</text>
        <circle v-for="s in shown" :key="s.index" :cx="65 + (s.values[0] as SeriesValue).x * 470" :cy="275 - (s.values[0] as SeriesValue).y * 235" r="6" :fill="s.color" stroke="white" stroke-width="2">
          <title>{{ s.name }} · Rt={{ (s.values[0] as SeriesValue).x }}，Ch={{ (s.values[0] as SeriesValue).y }}</title>
        </circle>
      </template>
      <template v-else-if="type === 'donut'">
        <circle cx="300" cy="155" r="90" fill="none" stroke="#eef1f7" stroke-width="30" />
        <circle v-for="(v, i) in (shown[0].values as number[])" :key="i" cx="300" cy="155" r="90" fill="none" :stroke="color(i)" stroke-width="30" :stroke-dasharray="`${(v / donutTotal) * 565.49} 565.49`" :stroke-dashoffset="ringOffset(i)" transform="rotate(-90 300 155)">
          <title>{{ labels[i] }}：{{ v }}（{{ Math.round((v / donutTotal) * 100) }}%）</title>
        </circle>
        <text x="300" y="150" text-anchor="middle" class="chart-center">{{ caption || (shown[0].values as number[]).reduce((a, b) => a + b, 0) }}</text>
        <text x="300" y="175" text-anchor="middle">{{ caption ? '分布' : '总标记数' }}</text>
        <text v-for="(label, i) in labels" :key="label" x="300" :y="285 + i * 15" text-anchor="middle" v-show="labels.length <= 2">{{ label }}：{{ Math.round(((shown[0].values as number[])[i] / donutTotal) * 100) }}%</text>
      </template>
      <template v-else>
        <g v-for="i in 6" :key="i">
          <line x1="55" :y1="275 - (i - 1) * 46" x2="555" :y2="275 - (i - 1) * 46" stroke="#e6eaf2" />
          <text x="45" :y="279 - (i - 1) * 46" text-anchor="end">{{ Math.round((((props.stacked ? stackedCap : cap) * (i - 1)) / 5) * 10) / 10 }}</text>
        </g>
        <text x="55" y="20">{{ yLabel }}</text>
        <text x="555" y="325" text-anchor="end">{{ xLabel }}</text>
        <template v-if="type === 'bar'">
          <g v-for="(s, j) in shown" :key="s.index">
            <rect v-for="(v, i) in (s.values as number[])" :key="i" v-bind="bar(v, i, j)" :fill="shown.length === 1 ? color(i) : s.color" rx="3">
              <title>{{ s.name }} · {{ labels[i] }}：{{ v }}</title>
            </rect>
          </g>
          <text v-for="(label, i) in labels" :key="label" :x="55 + ((i + 0.5) * 500) / labelsCount" y="299" text-anchor="middle">{{ label.length > 7 ? label.slice(0, 6) + '…' : label }}</text>
        </template>
        <template v-else>
          <path v-for="s in shown" :key="s.index" :d="path(s)" fill="none" :stroke="s.color" stroke-width="2.2"><title>{{ s.name }}</title></path>
          <text v-for="i in 6" :key="i" :x="55 + (i - 1) * 100" y="298" text-anchor="middle">{{ Math.round((((i - 1) * xCap) / 5) * 10) / 10 }}</text>
        </template>
      </template>
    </svg>
    <div v-else class="teach-small-empty">请点击图例，选择需要展示的数据。</div>
    <div class="teach-chart-legend">
      <template v-if="type === 'donut'"><span v-for="(label, i) in labels" :key="label"><i :style="{ background: color(i) }"></i>{{ label }} {{ (shown[0]?.values as number[])?.[i] ?? '—' }}</span></template>
      <template v-else><button v-for="s in indexed" :key="s.index" :aria-pressed="!hidden.includes(s.index)" :class="{ muted: hidden.includes(s.index) }" @click="toggle(s.index)"><i :style="{ background: s.color }"></i>{{ s.name }}</button></template>
    </div>
    <div v-if="tableOpen" class="teach-comparison-table-scroll">
      <table class="teach-data-table">
        <thead><tr><th>数据项</th><th v-for="s in indexed" :key="s.index">{{ s.name }}</th></tr></thead>
        <tbody>
          <tr v-for="i in Math.max(0, ...series.map((s) => s.values.length))" :key="i">
            <th>{{ labels[i - 1] || '采样点 ' + i }}</th>
            <td v-for="s in indexed" :key="s.index">{{ typeof s.values[i - 1] === 'object' ? `${(s.values[i - 1] as SeriesValue).x}, ${(s.values[i - 1] as SeriesValue).y}` : (s.values[i - 1] ?? '—') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </figure>
</template>
