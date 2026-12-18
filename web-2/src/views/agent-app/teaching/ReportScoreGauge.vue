<script setup lang="ts">
import { computed, useId } from 'vue'
import { ratingForScore } from './score-rating'

const props = withDefaults(defineProps<{ score: number | null; size?: number }>(), { size: 240 })
const gradientId = `report-score-gradient-${useId()}`
const rating = computed(() => ratingForScore(props.score))
const value = computed(() => rating.value ? props.score : null)
const percentage = computed(() => value.value ?? 0)
const colors = computed(() => ({
  '--score-gauge-size': `${props.size}px`,
  '--rating-color': rating.value?.color || '#838080',
  '--rating-end': rating.value?.endColor || '#BDC8D5',
}))
</script>

<template>
  <div class="report-score-circle" :style="colors" :data-rating="rating?.id || 'unrated'" role="img" :aria-label="value === null ? '暂无综合评分' : `综合评分 ${value} 分，${rating?.label}，满分 100 分`">
    <svg class="report-score-ring" viewBox="0 0 240 240" aria-hidden="true">
      <defs><linearGradient :id="gradientId" x1="28" y1="28" x2="212" y2="212" gradientUnits="userSpaceOnUse"><stop :stop-color="rating?.color || '#838080'" /><stop offset="1" :stop-color="rating?.endColor || '#BDC8D5'" /></linearGradient></defs>
      <circle class="report-score-orbit" cx="120" cy="120" r="113" />
      <circle class="report-score-track" cx="120" cy="120" r="96" />
      <circle class="report-score-ticks" cx="120" cy="120" r="96" pathLength="100" />
      <circle v-if="percentage > 0" class="report-score-progress" cx="120" cy="120" r="96" pathLength="100" :stroke="`url(#${gradientId})`" :stroke-dasharray="`${percentage} ${100 - percentage}`" transform="rotate(-90 120 120)" />
    </svg>
    <div class="report-score-core"><span>综合评分</span><strong>{{ value ?? '—' }}<small v-if="value !== null">分</small></strong><span class="report-score-grade">{{ rating?.label || '暂无评分' }}</span></div>
  </div>
</template>

<style scoped>
.report-score-circle { position: relative; flex: 0 0 var(--score-gauge-size); width: min(var(--score-gauge-size), 100%); aspect-ratio: 1; display: grid; place-items: center; border-radius: 50%; isolation: isolate; }
.report-score-circle::before { content: ''; position: absolute; inset: 18px; z-index: -1; border-radius: 50%; background: radial-gradient(circle at 45% 35%, #f5fdff 0%, color-mix(in srgb, var(--rating-color) 18%, transparent) 50%, transparent 74%); filter: blur(12px); }
.report-score-ring { position: absolute; inset: 0; display: block; width: 100%; height: 100%; overflow: visible; fill: none; }
.report-score-orbit { stroke: color-mix(in srgb, var(--rating-color) 40%, #fff); stroke-width: .8; stroke-dasharray: 1 3; opacity: .65; }
.report-score-track { stroke: color-mix(in srgb, var(--rating-color) 12%, #fff); stroke-width: 7; }
.report-score-ticks { stroke: color-mix(in srgb, var(--rating-color) 25%, #fff); stroke-width: 7; stroke-dasharray: .4 1.2; opacity: .6; }
.report-score-progress { stroke-width: 7; stroke-linecap: round; }
.report-score-core { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; width: 71%; aspect-ratio: 1; border: 1px solid rgb(255 255 255 / 85%); border-radius: 50%; background: radial-gradient(circle at 36% 22%, #f4fdff 0%, color-mix(in srgb, var(--rating-color) 8%, #f3faff) 50%, color-mix(in srgb, var(--rating-color) 18%, #f3faff) 100%); box-shadow: inset 0 2px 18px #fff9, 0 12px 28px color-mix(in srgb, var(--rating-color) 15%, transparent); }
.report-score-circle span { color: var(--ui-secondary); font-size: 13px; line-height: 22px; }
.report-score-circle strong { display: inline-flex; align-items: baseline; justify-content: center; gap: 4px; font-family: var(--ui-number-font); font-size: clamp(32px, calc(var(--score-gauge-size) * .2), 48px); font-weight: var(--ui-number-weight); line-height: 1.25; color: var(--rating-color); font-variant-numeric: tabular-nums; }
.report-score-circle small { margin: 0; font-size: 14px; line-height: 22px; font-weight: 400; }
.report-score-circle .report-score-grade { padding: 1px 12px; border: 1px solid #fff9; border-radius: 20px; background: #ffffff80; color: var(--rating-color); }
</style>
