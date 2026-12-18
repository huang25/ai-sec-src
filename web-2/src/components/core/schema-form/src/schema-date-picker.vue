<script setup lang="ts">
  import { computed } from 'vue';
  import dayjs, { type Dayjs } from 'dayjs';
  import { useInjectFormItemContext } from 'ant-design-vue/es/form/FormItemContext';
  import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue';

  type DateValue = string | Dayjs | null;
  const value = defineModel<DateValue | DateValue[]>('value');
  const props = withDefaults(defineProps<{
    range?: boolean;
    showTime?: boolean | object;
    valueFormat?: string;
    format?: string;
    disabledDate?: (date: Dayjs) => boolean;
    allowClear?: boolean;
  }>(), { allowClear: true });
  const emit = defineEmits<{
    change: [value: DateValue | DateValue[], text: string | string[]];
    blur: [event: FocusEvent];
  }>();
  const formItem = useInjectFormItemContext();

  const type = computed(() => props.range
    ? (props.showTime ? 'dateTimeRange' : 'dateRange')
    : (props.showTime ? 'dateTime' : 'date'));
  const pickerFormat = computed(() => props.showTime ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD');

  function formatValue(input?: DateValue) {
    const date = input ? dayjs(input) : null;
    return date?.isValid() ? date.format(pickerFormat.value) : '';
  }

  const pickerValue = computed<string | [string, string]>(() => {
    if (props.range) {
      const [start, end] = Array.isArray(value.value) ? value.value : [];
      return [formatValue(start), formatValue(end)];
    }
    return formatValue(Array.isArray(value.value) ? null : value.value);
  });

  function change(next: string | [string, string]) {
    const dates = (Array.isArray(next) ? next : [next]).filter(Boolean).map(date => dayjs(date));
    const values = props.valueFormat ? dates.map(date => date.format(props.valueFormat)) : dates;
    const text = dates.map(date => date.format(props.format || pickerFormat.value));
    const output = props.range ? values : (values[0] ?? null);
    value.value = output;
    emit('change', output, props.range ? text : (text[0] ?? ''));
    formItem.onFieldChange();
  }

  function blur(event: FocusEvent) {
    emit('blur', event);
    formItem.onFieldBlur();
  }
</script>

<template>
  <ConsoleDate
    :model-value="pickerValue"
    :type="type"
    :show-clear="props.allowClear"
    :disabled-date="props.disabledDate ? date => Boolean(props.disabledDate?.(dayjs(date))) : undefined"
    @update:model-value="change"
    @blur="blur"
  />
</template>
