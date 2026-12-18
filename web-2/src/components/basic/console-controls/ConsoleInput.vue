<script setup lang="ts">
  import { computed, getCurrentInstance, h, nextTick, normalizeClass, ref, useAttrs, useSlots, watchPostEffect } from 'vue';
  import type { CSSProperties, HTMLAttributes } from 'vue';
  import type { VueJsxNode } from '@kousum/semi-ui-vue/dist/interface';
  import { Form } from 'ant-design-vue';
  import { SearchOutlined } from '@ant-design/icons-vue';
  import SemiInput from '@kousum/semi-ui-vue/dist/input';
  import SemiTextArea from '@kousum/semi-ui-vue/dist/input/textArea';

  defineOptions({ inheritAttrs: false });
  const props = withDefaults(defineProps<{
    modelValue?: string | number | null;
    value?: string | number | null;
    defaultValue?: string | number;
    modelModifiers?: { number?: boolean; trim?: boolean };
    clearable?: boolean;
    allowClear?: boolean;
    type?: string;
    disabled?: boolean;
    readonly?: boolean;
    readOnly?: boolean;
    multiline?: boolean;
    search?: boolean;
    autoSize?: boolean | { minRows?: number; maxRows?: number };
    showCount?: boolean;
    size?: 'small' | 'middle' | 'default' | 'large';
  }>(), { clearable: true, allowClear: undefined, type: 'text' });
  const emit = defineEmits<{
    'update:modelValue': [value: string | number];
    'update:value': [value: string];
    change: [event: Event];
    input: [event: Event];
    clear: [event: Event];
    blur: [event: Event];
    focus: [event: Event];
    keyup: [event: KeyboardEvent];
    keydown: [event: KeyboardEvent];
    pressEnter: [event: KeyboardEvent];
    search: [value: string, event: KeyboardEvent];
  }>();
  const attrs = useAttrs();
  const slots = useSlots();
  const control = ref();
  const formItem = Form.useInjectFormItemContext();
  const localValue = ref<string | number>(props.defaultValue ?? '');
  const instance = getCurrentInstance()!;
  const current = computed(() => {
    const passed = instance.vnode.props || {};
    if (Object.hasOwn(passed, 'modelValue') || Object.hasOwn(passed, 'model-value')) return props.modelValue ?? '';
    if (Object.hasOwn(passed, 'value')) return props.value ?? '';
    return localValue.value;
  });
  const isReadonly = computed(() => props.readonly || props.readOnly);
  const showClear = computed(() => (props.allowClear ?? props.clearable) && !props.disabled && !isReadonly.value);
  const input = () => control.value?.$el?.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement | undefined;
  // Semi 会把非声明属性同时挂在外框和原生控件上，表单 id 只保留在输入元素上。
  watchPostEffect(() => {
    const field = input();
    const id = attrs.id ?? formItem.id.value;
    current.value;
    if (field && id) field.id = String(id);
    control.value?.$el?.removeAttribute('id');
  });
  function bindings() {
    const { class: className, style, inputmode, autofocus, ...rest } = attrs;
    return {
      ...rest,
      id: attrs.id ?? formItem.id.value,
      className: normalizeClass(['console-control', 'console-input', { 'console-search': props.search }, className]),
      style: style as CSSProperties | undefined,
      ...(attrs.maxlength !== undefined ? { maxlength: Number(attrs.maxlength) } : {}),
      ...(attrs.minlength !== undefined ? { minlength: Number(attrs.minlength) } : {}),
      ...(attrs.rows !== undefined ? { rows: Number(attrs.rows) } : {}),
      inputMode: inputmode as HTMLAttributes['inputmode'],
      autoFocus: autofocus === '' || autofocus === true,
      size: props.size === 'middle' ? 'default' : props.size,
      disabled: props.disabled,
      readonly: isReadonly.value,
      showClear: showClear.value,
    };
  }
  function change(value: string, source?: Event) {
    localValue.value = value;
    const field = input();
    if (field) field.value = value;
    // Semi 的清除事件来自图标，转换为与原输入框一致的 target.value。
    const event = source && source.target === field ? source : new Event('input');
    if (event !== source) Object.defineProperty(event, 'target', { value: field });
    let model: string | number = props.modelModifiers?.trim ? value.trim() : value;
    if (props.modelModifiers?.number && model !== '' && Number.isFinite(Number(model))) model = Number(model);
    emit('update:modelValue', model);
    emit('update:value', value);
    emit('input', event);
    emit('change', event);
    formItem.onFieldChange();
  }
  function blur(event: Event) {
    emit('blur', event);
    formItem.onFieldBlur();
  }
  async function clear(event: Event) {
    await nextTick();
    emit('clear', event);
  }
  function enter(event: KeyboardEvent) {
    emit('pressEnter', event);
    if (props.search) emit('search', String(current.value), event);
  }
  defineExpose({
    focus: (options?: FocusOptions) => input()?.focus(options),
    blur: () => input()?.blur(),
    select: () => input()?.select(),
    input,
  });
</script>

<template>
  <SemiTextArea
    v-if="multiline"
    :class="bindings().className"
    ref="control"
    v-bind="bindings()"
    :value="String(current)"
    :autosize="autoSize"
    :show-counter="showCount"
    @change="change"
    @blur="blur"
    @focus="emit('focus', $event)"
    @clear="clear"
    @key-up="emit('keyup', $event as KeyboardEvent)"
    @key-down="emit('keydown', $event as KeyboardEvent)"
    @enter-press="enter"
  />
  <SemiInput
    v-else
    ref="control"
    v-bind="bindings()"
    :value="String(current)"
    :type="type"
    :mode="type === 'password' ? 'password' : undefined"
    :prefix="slots.prefix?.() ?? (search ? h(SearchOutlined) : attrs.prefix as VueJsxNode)"
    :suffix="slots.suffix?.() ?? attrs.suffix as VueJsxNode"
    @change="change"
    @blur="blur"
    @focus="emit('focus', $event)"
    @clear="clear"
    @key-up="emit('keyup', $event as KeyboardEvent)"
    @key-down="emit('keydown', $event as KeyboardEvent)"
    @enter-press="enter"
  />
</template>
