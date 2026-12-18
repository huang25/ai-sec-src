<script setup lang="ts">
import ReportScoreGauge from './ReportScoreGauge.vue'
import { scoreRatings } from './score-rating'
</script>

<template>
  <section class="score-preview" aria-label="四种评分等级示例">
    <p class="score-preview-note">以下为四种评分状态的示例分数，不代表当前课程的评测结果。</p>
    <div class="score-preview-grid">
      <article v-for="rating in scoreRatings" :key="rating.id" class="score-preview-card" :style="{ '--rating-color': rating.color }">
        <ReportScoreGauge :score="rating.sample" :size="176" />
        <p class="score-preview-range"><i aria-hidden="true" />{{ rating.label }}<span>{{ rating.range }}</span></p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.score-preview { container-type: inline-size; }
.score-preview-note { margin: 0 0 20px; font-size: 14px; line-height: 22px; color: var(--ui-muted); }
.score-preview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.score-preview-card { display: grid; justify-items: center; gap: 12px; padding: 18px 12px; border: 1px solid #e7edf5; border-radius: 14px; background: radial-gradient(ellipse at 50% 20%, color-mix(in srgb, var(--rating-color) 10%, transparent), transparent 70%), #f9fcff; }
.score-preview-range { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; margin: 0; font-size: 14px; line-height: 22px; color: var(--ui-text); }
.score-preview-range i { width: 6px; height: 6px; border-radius: 50%; background: var(--rating-color); }
.score-preview-range span { flex-basis: 100%; text-align: center; color: var(--ui-muted); font-family: var(--ui-number-font); font-size: 13px; }
@container (max-width: 760px) { .score-preview-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 380px) { .score-preview-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
