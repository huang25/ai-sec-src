<template>
  <div class="date-filter">
    <div v-if="presets" class="ay-segmented date-presets" :aria-label="`${label}时间范围`">
      <button
        v-for="p in PRESETS"
        :key="p.n"
        type="button"
        :aria-pressed="modelValue !== 'custom' && Number(modelValue) === p.n"
        @click="selectPreset(p.n)"
      >
        {{ p.label }}
      </button>
    </div>
    <ConsoleDate
      class="date-range-control"
      :aria-label="`${label}日期范围`"
      :model-value="displayRange"
      @update:model-value="updateRange"
    />
  </div>
</template>

<script lang="ts" setup>
  import { computed } from 'vue';
  import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue';
  import { resolveDateRange } from '@/utils/date-range';
  import type { DatePreset } from '@/utils/date-range';

  /** 移植自 front/src/components/DateRange.vue，样式见 src/styles/front/date-range.css */
  defineOptions({
    name: 'FrontDateRange',
  });

  const PRESETS = [
    { n: 1, label: '今日' },
    { n: 7, label: '近7天' },
    { n: 30, label: '近30天' },
  ] as const;

  const props = withDefaults(
    defineProps<{
      modelValue?: number | string;
      start?: string;
      end?: string;
      label?: string;
      presets?: boolean;
    }>(),
    {
      modelValue: 'all',
      start: '',
      end: '',
      label: '时间',
      presets: true,
    },
  );

  const emit = defineEmits<{
    (e: 'update:modelValue', value: number | string): void;
    (e: 'update:start', value: string): void;
    (e: 'update:end', value: string): void;
  }>();

  const displayRange = computed<[string, string]>(() => {
    if (props.modelValue === 'all') return ['', ''];
    if (props.modelValue === 'custom') {
      return [props.start, props.end];
    }
    const { start, end } = resolveDateRange({ days: Number(props.modelValue) as DatePreset });
    return [start, end];
  });

  function selectPreset(days: number) {
    if (Number(props.modelValue) === days) {
      updateRange(['', '']);
      return;
    }
    const range = resolveDateRange({ days: days as DatePreset });
    emit('update:start', range.start);
    emit('update:end', range.end);
    emit('update:modelValue', days);
  }

  function updateRange([start, end]: [string, string]) {
    emit('update:start', start);
    emit('update:end', end);
    emit('update:modelValue', start || end ? 'custom' : 'all');
  }
</script>
