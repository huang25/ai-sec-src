<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ReportDimensionIcon from './ReportDimensionIcon.vue'
import ReportScoreGauge from './ReportScoreGauge.vue'
import TeachingScorePreview from './TeachingScorePreview.vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import type { ClassroomReport } from './classroom-evaluation'

const props = defineProps<{
  task: Record<string, unknown> & { mediaType?: string; course?: string }
  report?: { unifiedReport?: ClassroomReport } | null
  previewGrades?: boolean
}>()
const tab = ref('evaluation')
const showGradePreview = ref(!!props.previewGrades)
watch(() => props.previewGrades, value => { if (value) showGradePreview.value = true })
// 只显示本次任务保存的模型结果，不用演示分数或模板纪要替代缺失结果。
const data = computed(() => props.report?.unifiedReport)
const groups = computed(() => [...new Set((data.value?.dimensions || []).map(item => item.group))].map(name => {
  const items = data.value!.dimensions.filter(item => item.group === name)
  const scored = items.filter(item => item.score !== null && Number.isFinite(item.score))
  const weight = scored.reduce((sum, item) => sum + item.weight, 0)
  return { name, items, score: weight > 0 ? scored.reduce((sum, item) => sum + Number(item.score) * item.weight, 0) / weight : null }
}))
const score = computed(() => data.value?.score != null && Number.isFinite(data.value.score) ? data.value.score : null)

function indicatorScore(value: number | null) { return value !== null && Number.isFinite(value) ? `${value} / 5` : '证据不足' }
function percentage(value: number | null) { return value !== null ? Math.max(0, Math.min(100, value * 20)) : 0 }
</script>

<template>
  <article class="classroom-unified-report">
    <template v-if="data">
      <nav class="teach-report-tabs" aria-label="报告内容" role="tablist">
        <button id="teaching-evaluation-tab" role="tab" :aria-selected="tab === 'evaluation'" aria-controls="teaching-evaluation-panel" :class="{ active: tab === 'evaluation' }" @click="tab = 'evaluation'">评测报告</button>
        <button id="teaching-minutes-tab" role="tab" :aria-selected="tab === 'minutes'" aria-controls="teaching-minutes-panel" :class="{ active: tab === 'minutes' }" @click="tab = 'minutes'">课程纪要</button>
      </nav>
      <section v-if="tab === 'evaluation'" id="teaching-evaluation-panel" role="tabpanel" aria-labelledby="teaching-evaluation-tab" class="teach-report-content">
        <section class="report-score-overview" aria-label="综合评分">
          <ReportScoreGauge :score="score" />
          <div class="report-score-description">
            <h3>{{ task.course || '未命名课程' }}</h3>
            <span v-if="data.rule.name" class="report-rule-tag" :aria-label="`评测规则：${data.rule.name}`">{{ data.rule.name }}</span>
            <p v-if="data.rule.description">{{ data.rule.description }}</p>
            <dl class="report-dimension-scores">
              <div v-for="group in groups" :key="group.name"><dt>{{ group.name }}</dt><dd>{{ group.score === null ? '—' : group.score.toFixed(1) }}<small v-if="group.score !== null"> / 5</small></dd><div class="report-dimension-bar" aria-hidden="true"><i :style="{ width: `${percentage(group.score)}%` }" /></div></div>
            </dl>
          </div>
        </section>
        <p v-if="task.mediaType !== 'video' && !data.rule.custom" class="report-evidence-note">音频无画面证据，信息技术融合、摄制规范暂不评分；总分按其余有效指标权重折算。</p>
        <section v-if="data.rule.mode === 'text' && data.rule.content" class="report-text-rule"><h3>评测规则</h3><p>{{ data.rule.content }}</p></section>
        <section class="report-indicators">
          <h3 class="report-section-title">评测指标分析</h3>
          <section v-for="group in groups" :key="group.name" class="report-dimension-section">
            <header class="report-dimension-heading"><ReportDimensionIcon :dimension="group.name" /><h4>{{ group.name || '未命名维度' }}</h4><span>{{ group.items.length }} 项指标</span></header>
            <div v-for="item in group.items" :key="item.name" class="report-indicator">
              <div class="report-indicator-heading"><h5>{{ item.name }}</h5><span>权重 {{ item.weight }}%</span><strong :class="{ unscored: item.score === null }">{{ indicatorScore(item.score) }}</strong></div>
              <dl class="report-indicator-detail"><div><dt>评分依据</dt><dd>{{ item.evidence || '本次报告未提供该项评分依据。' }}</dd></div><div><dt>改进建议</dt><dd>{{ item.suggestion || '本次报告未提供该项改进建议。' }}</dd></div></dl>
            </div>
          </section>
          <p v-if="!groups.length" class="report-empty">本次报告未提供指标明细。</p>
        </section>
        <section v-if="task.mediaType === 'video' && data.frames?.length" class="report-frames">
          <h3 class="report-section-title">关键画面分析</h3>
          <div v-for="(frame, index) in data.frames" :key="index" class="report-frame"><time>{{ frame.time }}</time><div><h4>{{ frame.title }}</h4><p>{{ frame.text }}</p></div></div>
        </section>
      </section>
      <section v-else id="teaching-minutes-panel" role="tabpanel" aria-labelledby="teaching-minutes-tab" class="teach-report-content report-minutes">
        <section v-for="(item, index) in data.minutes || []" :key="index" class="report-minute-section">
          <h3 class="report-section-title">{{ item.title }}</h3><p>{{ item.text }}</p>
          <section v-for="(detail, detailIndex) in item.details || []" :key="detailIndex" class="report-minute-detail"><h4>{{ detail.title }}</h4><p>{{ detail.text }}</p></section>
        </section>
        <p v-if="!data.minutes?.length" class="report-empty">本次报告未提供课程纪要。</p>
      </section>
    </template>
    <p v-else class="report-missing" role="status">本次运行未产出结构化报告，请重试测评。</p>
    <ConsoleDialog v-model:open="showGradePreview" title="评分标准" description="综合评分按优秀、良好、合格、待改进四个等级展示。" :width="1000" :footer="null">
      <TeachingScorePreview v-if="showGradePreview" />
    </ConsoleDialog>
  </article>
</template>

<style scoped>
.classroom-unified-report { padding: 12px 32px 40px; color: var(--ui-secondary); font-size: 14px; line-height: 1.8; }
.classroom-unified-report h3, .classroom-unified-report h4, .classroom-unified-report h5, .classroom-unified-report p, .classroom-unified-report dl, .classroom-unified-report dd { margin: 0; }
.teach-report-content { display: grid; gap: 24px; }
.report-score-overview { display: flex; align-items: center; gap: 36px; padding: 16px 12px 28px; border-radius: 16px; }
.report-score-description { flex: 1; min-width: 0; }
.report-score-description h3 { margin-bottom: 10px; font-size: 22px; line-height: 32px; font-weight: 600; color: var(--ui-text); overflow-wrap: anywhere; }
.report-rule-tag { display: inline-flex; max-width: 100%; padding: 3px 10px; border: 1px solid #d6e7ff; border-radius: 6px; background: linear-gradient(110deg, #eaf1ff, #ebf9ff); color: var(--ui-accent); font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.report-score-description p { margin-top: 10px; color: var(--ui-muted); }
.report-dimension-scores { display: grid; grid-template-columns: repeat(auto-fit, minmax(108px, 1fr)); gap: 12px; margin-top: 20px !important; }
.report-dimension-scores > div { padding: 12px 14px; border: 1px solid #ffffffd9; border-radius: 12px; background: #ffffffb3; box-shadow: 0 4px 18px #5e8bcd06; }
.report-dimension-scores dt { font-size: 14px; color: var(--ui-secondary); }
.report-dimension-scores dd { margin: 4px 0 8px; font-size: 28px; line-height: 30px; font-weight: 600; color: var(--ui-text); }
.report-dimension-scores small { font-size: 12px; font-weight: 400; color: var(--ui-placeholder); }
.report-dimension-bar { height: 4px; overflow: hidden; border-radius: 2px; background: #dfebfb; }
.report-dimension-bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--ui-accent), #4bcdec); }
.report-evidence-note { padding: 12px 16px; border-radius: 6px; background: #f0f1ff; color: var(--ui-secondary); }
.report-section-title { font-size: 18px; line-height: 28px; font-weight: 600; color: var(--ui-text); margin-bottom: 16px !important; }
.report-dimension-section { margin-top: 16px; border: 1px solid #fff; border-radius: 14px; overflow: hidden; background: #ffffffed; box-shadow: 0 4px 20px #5b85b805; }
.report-dimension-heading { display: flex; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #e9f0f8; }
.report-dimension-heading h4 { font-size: 16px; line-height: 24px; font-weight: 600; background: var(--report-title-gradient, linear-gradient(90deg, #0044cb, #5654f3)); background-clip: text; -webkit-background-clip: text; color: transparent; }
.report-dimension-heading > span:last-child { margin-left: auto; font-size: 13px; color: var(--ui-muted); }
.report-indicator { padding: 20px; }
.report-indicator + .report-indicator { border-top: 1px solid #f0f0f4; }
.report-indicator-heading { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.report-indicator-heading h5 { font-size: 16px; line-height: 24px; color: var(--ui-text); font-weight: 500; }
.report-indicator-heading > span { color: var(--ui-muted); font-size: 13px; }
.report-indicator-heading strong { margin-left: auto; padding: 2px 10px; border-radius: 6px; background: #eef5ff; color: var(--ui-accent); font-size: 16px; line-height: 24px; font-weight: var(--ui-number-weight); }
.report-indicator-heading strong.unscored { background: #f5f7fa; font-size: 14px; color: var(--ui-muted); font-weight: 400; }
.report-indicator-detail { display: grid; gap: 12px; }
.report-indicator-detail > div { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 12px; }
.report-indicator-detail dt { color: var(--ui-muted); }
.report-indicator-detail dd, .report-text-rule p, .report-minute-section p, .report-frame p { white-space: pre-line; overflow-wrap: anywhere; }
.report-text-rule, .report-minute-section, .report-frames { background: #ffffffed; border: 1px solid #fff; border-radius: 14px; padding: 24px; }
.report-text-rule h3 { color: var(--ui-text); font-size: 18px; margin-bottom: 12px; }
.report-minute-detail { margin-top: 20px; padding-left: 16px; border-left: 2px solid #e9eaff; }
.report-minute-detail h4, .report-frame h4 { color: var(--ui-text); font-size: 16px; font-weight: 500; margin-bottom: 8px; }
.report-frame { display: flex; gap: 20px; padding: 16px 0; }
.report-frame + .report-frame { border-top: 1px solid #f0f0f4; }
.report-frame time { color: var(--ui-accent, #4a53f8); font-variant-numeric: tabular-nums; }
.report-empty, .report-missing { padding: 40px 16px; background: #fff; border-radius: 8px; text-align: center; color: var(--ui-muted); }
@container (max-width: 760px) {
  .report-score-overview { flex-direction: column; gap: 24px; padding: 8px 0 16px; }
  .report-score-circle { flex: none; width: min(240px, 100%); height: auto; aspect-ratio: 1; }
  .report-score-description { width: 100%; text-align: center; }
  .report-dimension-scores { grid-template-columns: repeat(2, minmax(0, 1fr)); text-align: left; }
}
@container (max-width: 540px) { .classroom-unified-report { padding-inline: 24px; } }
@media (max-width: 640px) { .report-indicator, .report-dimension-heading { padding: 16px; } .report-indicator-detail > div { grid-template-columns: 1fr; gap: 4px; } .report-text-rule, .report-minute-section, .report-frames { padding: 16px; } }
</style>
