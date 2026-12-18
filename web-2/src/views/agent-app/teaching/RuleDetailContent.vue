<script setup lang="ts">
import { Table } from 'ant-design-vue'
import type { TableColumnsType } from 'ant-design-vue'
import type { TeachingRule } from '@/api/backend/api/teachingAgent'
import { ruleRows, type RuleRow } from './teaching-rule-model'
import ReportDimensionIcon from './ReportDimensionIcon.vue'

const props = defineProps<{
  rule: TeachingRule
}>()

const detailColumns: TableColumnsType<RuleRow> = [
  { title: '维度', dataIndex: 'group', key: 'group', width: 240 },
  { title: '指标', dataIndex: 'name', key: 'name', width: 360 },
  { title: '分值', dataIndex: 'weight', key: 'weight', width: 120, customRender: ({ text }) => `${text} 分` },
]
</script>

<template>
  <div class="rule-detail-body">
    <h3 class="rule-detail-title">{{ props.rule.name }}</h3>
    <div v-if="props.rule.mode === 'text'" class="rule-text-content">
      {{ props.rule.text }}
    </div>
    <Table
      v-else
      :columns="detailColumns"
      :data-source="ruleRows(props.rule)"
      :pagination="false"
      :scroll="{ x: 720 }"
      size="small"
      :row-key="(item: RuleRow) => item.group + item.name"
      :bordered="true"
    >
      <template #bodyCell="{ column, record }">
        <span v-if="column.key === 'group'" class="rule-dimension-label">
          <ReportDimensionIcon :dimension="record.group" :size="32" />{{ record.group || '未命名维度' }}
        </span>
        <template v-else-if="column.key === 'weight'">{{ record.weight }} 分</template>
        <template v-else>{{ record.name }}</template>
      </template>
    </Table>
  </div>
</template>

<style scoped>
.rule-dimension-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.rule-detail-title {
  color: var(--ui-text);
  font-size: 18px;
  margin: 12px 0 8px;
}
.rule-text-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #fafbfe;
  border: 1px solid #e1e7f0;
  border-radius: 8px;
  padding: 16px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ui-secondary);
}
</style>
