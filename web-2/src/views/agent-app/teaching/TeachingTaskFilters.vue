<script setup lang="ts">
import { computed } from 'vue'
import { Button } from 'ant-design-vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import { schoolStages, schoolSubjects } from './teaching-report'
import type { TeachingFilters } from './useTeaching'
import { teachingStateLabels as stateLabels } from './teaching-utils'

const props = defineProps<{
  modelValue: TeachingFilters
  admin: boolean
}>()
const emit = defineEmits(['update:modelValue'])

const statusOptions = Object.entries(stateLabels).map(([value, label]) => ({ value, label }))
const toOptions = (values: string[]) => values.map(value => ({ label: value, value }))

const active = computed(() =>
  ['query', 'status', 'start', 'end', 'stage', 'grade', 'subject'].some(
    (k) => (props.modelValue as unknown as Record<string, string>)[k],
  ),
)

function update(key: string, value: string) {
  // 只向上抛出补丁，由父级写入自己的 reactive filters 对象。
  // 父级 filters 是 const reactive，v-model 直接赋值不会生效，故用 patch 事件。
  emit('update:modelValue', {
    ...props.modelValue,
    [key]: value,
    ...(key === 'stage' ? { grade: '' } : {}),
  })
}

function reset() {
  emit('update:modelValue', {
    query: '', teacher: '', status: '', start: '', end: '', stage: '', grade: '', subject: '',
  })
}

</script>

<template>
  <div class="teach-inline-filters">
    <div class="teach-search-field">
      <ConsoleSearch
        :model-value="modelValue.query"
        placeholder="搜索任务、课程、教师或文件名"
        aria-label="搜索任务、课程、教师或文件名"
        clearable
        @update:model-value="update('query', $event)"
      />
    </div>
    <ConsoleSelect
      v-if="admin"
      :model-value="modelValue.status"
      :options="statusOptions"
      placeholder="全部状态"
      style="width: 120px"
      clearable
      empty-value=""
      @update:model-value="update('status', $event)"
    />
    <ConsoleSelect
      :model-value="modelValue.stage"
      :options="toOptions(Object.keys(schoolStages))"
      placeholder="全部学段"
      style="width: 110px"
      clearable
      empty-value=""
      @update:model-value="update('stage', $event)"
    />
    <ConsoleSelect
      :model-value="modelValue.grade"
      :options="toOptions(schoolStages[modelValue.stage] || [])"
      placeholder="全部年级"
      style="width: 110px"
      clearable
      empty-value=""
      :disabled="!modelValue.stage"
      @update:model-value="update('grade', $event)"
    />
    <ConsoleSelect
      :model-value="modelValue.subject"
      :options="toOptions(schoolSubjects)"
      placeholder="全部学科"
      style="width: 120px"
      clearable
      empty-value=""
      @update:model-value="update('subject', $event)"
    />
    <ConsoleDate
      class="date-range-control"
      aria-label="课程日期范围"
      :model-value="[modelValue.start, modelValue.end]"
      @update:model-value="([start, end]) => emit('update:modelValue', { ...modelValue, start, end })"
    />
    <Button v-if="active" type="link" size="small" @click="reset">重置</Button>
    <slot name="actions" />
  </div>
</template>

<style scoped>
.teach-inline-filters {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
}
.teach-search-field { width: 320px; max-width: 100%; flex: 0 0 320px; }
.teach-search-field :deep(.semi-input-wrapper) { width: 100%; }
@container (max-width: 640px) {
  .teach-search-field { width: 100%; flex-basis: 100%; }
}
</style>
