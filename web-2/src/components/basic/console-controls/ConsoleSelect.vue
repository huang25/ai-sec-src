<script setup lang="ts" generic="Value extends string | number | (string | number)[]">
  import { normalizeClass, ref, watchPostEffect } from 'vue';
  import SemiSelect from '@kousum/semi-ui-vue/dist/select';

  defineOptions({ inheritAttrs: false });

  const root = ref<HTMLElement>();
  const model = defineModel<Value>({ required: true });
  const props = defineProps<{
    options: { label: string; value: string | number; disabled?: boolean }[];
    clearable?: boolean;
    disabled?: boolean;
    searchable?: boolean;
    emptyValue?: Value;
    ariaLabel?: string;
    ariaLabelledby?: string;
    placeholder?: string;
  }>();

  // Semi Vue 的触发器写死了 aria-label，补回各业务筛选器原来的名称。
  watchPostEffect(() => {
    const trigger = root.value?.querySelector('[role="combobox"]');
    const label = props.ariaLabel || props.placeholder;
    if (label) trigger?.setAttribute('aria-label', label);
    if (props.ariaLabelledby) trigger?.setAttribute('aria-labelledby', props.ariaLabelledby);
  });

  function select(value: unknown) {
    if (value == null) {
      if (props.emptyValue !== undefined) model.value = props.emptyValue;
      return;
    }
    if (Array.isArray(value) === Array.isArray(model.value)) model.value = value as Value;
  }
</script>

<template>
  <span ref="root" class="console-select-field">
    <SemiSelect
      v-bind="{ ...$attrs, class: undefined }"
      :class-name="normalizeClass(['console-control', $attrs.class])"
      :placeholder="props.placeholder"
      :value="model"
      :option-list="props.options"
      :multiple="Array.isArray(model)"
      :filter="props.searchable"
      :search-position="props.searchable ? 'dropdown' : undefined"
      :search-placeholder="props.searchable ? '搜索选项' : undefined"
      :show-clear="props.clearable"
      :disabled="props.disabled"
      :z-index="1100"
      @change="select"
    />
  </span>
</template>
