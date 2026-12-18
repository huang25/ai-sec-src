<script setup lang="ts" generic="Value extends string | [string, string]">
  import { computed, normalizeClass, ref, watchPostEffect } from 'vue';
  import dayjs from 'dayjs';
  import SemiDatePicker from '@kousum/semi-ui-vue/dist/datePicker';

  defineOptions({ inheritAttrs: false });

  const model = defineModel<Value>({ required: true });
  const props = withDefaults(defineProps<{
    min?: string;
    type?: 'date' | 'dateTime' | 'dateRange' | 'dateTimeRange';
    placeholder?: string | string[];
    disabledDate?: (date: Date) => boolean;
    ariaLabel?: string;
    showClear?: boolean;
  }>(), { showClear: true });

  const root = ref<HTMLElement>();
  watchPostEffect(() => {
    if (props.ariaLabel) root.value?.querySelector('[role="combobox"]')?.setAttribute('aria-label', props.ariaLabel);
  });

  const type = computed(() => props.type ?? (Array.isArray(model.value) ? 'dateRange' : 'date'));
  const withTime = computed(() => type.value === 'dateTime' || type.value === 'dateTimeRange');
  const range = computed(() => type.value === 'dateRange' || type.value === 'dateTimeRange');
  const value = computed(() => Array.isArray(model.value) ? model.value.filter(Boolean) : model.value);

  function isOutsideRange(date?: Date) {
    return Boolean(date && (
      (range.value && dayjs(date).isAfter(dayjs(), 'day'))
      || (props.min && dayjs(date).format('YYYY-MM-DD') < props.min)
      || props.disabledDate?.(date)
    ));
  }

  function change(_dates?: unknown, formatted?: string | string[] | Date | Date[]) {
    if (Array.isArray(model.value)) {
      const [start, end] = Array.isArray(formatted) ? formatted : [];
      const first = typeof start === 'string' ? start : '';
      const last = typeof end === 'string' ? end : '';
      // 手动输入也不能绕过日历的日期限制；单日期的到期时间选择不受影响。
      if ([first, last].some(date => date && isOutsideRange(dayjs(date).toDate()))) return;
      // 范围控件与手动输入共用同一校验，开始日期始终不晚于结束日期。
      model.value = (first && last && first > last ? [last, first] : [first, last]) as Value;
    } else {
      model.value = (typeof formatted === 'string' ? formatted : '') as Value;
    }
  }
</script>

<template>
  <span ref="root" class="console-date-field">
    <SemiDatePicker
      v-bind="{ ...$attrs, class: undefined }"
      :class-name="normalizeClass(['console-date', $attrs.class])"
      dropdown-class-name="console-date-panel"
      :type="type"
      :value="value"
      :format="withTime ? 'yyyy-MM-dd HH:mm:ss' : 'yyyy-MM-dd'"
      :placeholder="props.placeholder ?? (range ? ['开始日期', '结束日期'] : (withTime ? '请选择日期和时间' : '请选择日期'))"
      :need-confirm="withTime"
      :show-clear="props.showClear"
      :disabled-date="isOutsideRange"
      :z-index="1100"
      @change="change"
    />
  </span>
</template>
