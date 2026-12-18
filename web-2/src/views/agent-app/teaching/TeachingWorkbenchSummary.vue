<script setup lang="ts">
import { computed } from 'vue'
import type { TeachingSummary } from '@/api/backend/api/teachingAgent'

const props = defineProps<{
  summary: TeachingSummary
}>()

const elapsed = computed(() => {
  const minutes = props.summary.totalDuration || 0
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return hours ? `${hours} 小时 ${mins} 分` : `${mins} 分钟`
})
</script>

<template>
  <dl class="teach-compact-summary" aria-label="教学任务统计">
    <div>
      <dt>总任务数</dt>
      <dd>{{ summary.totalTasks }}<small>个</small></dd>
    </div>
    <div title="已完成任务的累计处理时长">
      <dt>累计处理时长</dt>
      <dd>{{ elapsed }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.teach-compact-summary {
  display: flex;
  align-items: baseline;
  gap: 22px;
  margin: 0;
  padding-top: 7px;
}
.teach-compact-summary > div {
  display: flex;
  align-items: baseline;
  gap: 9px;
  white-space: nowrap;
}
.teach-compact-summary > div + div {
  border-left: 1px solid #e2e8f1;
  padding-left: 22px;
}
.teach-compact-summary dt {
  font-size: 12px;
  color: var(--ui-muted);
}
.teach-compact-summary dd {
  margin: 0;
  color: var(--ui-text);
  font-size: 18px;
  font-weight: 600;
  line-height: 1.5;
}
.teach-compact-summary small {
  margin-left: 4px;
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}
@media (max-width: 900px) {
  .teach-compact-summary {
    gap: 14px;
  }
  .teach-compact-summary > div {
    gap: 6px;
  }
  .teach-compact-summary > div + div {
    padding-left: 14px;
  }
  .teach-compact-summary dd {
    font-size: 16px;
  }
  .teach-compact-summary dt {
    font-size: 12px;
  }
}
</style>
