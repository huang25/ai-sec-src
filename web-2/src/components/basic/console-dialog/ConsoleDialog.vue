<script setup lang="ts">
import { useAttrs, useSlots } from 'vue';
import { Modal } from 'ant-design-vue';
import ProConfigProvider from '@/components/basic/pro-config-provider/index.vue';
import { dialogDescription } from './descriptions';

defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{
  open?: boolean;
  visible?: boolean;
  title?: string;
  description?: string;
  drawer?: boolean;
  width?: string | number;
  wrapClassName?: string;
  rootClassName?: string;
}>(), { open: undefined, visible: undefined });
const emit = defineEmits(['update:open', 'update:visible', 'ok', 'cancel', 'close']);
const attrs = useAttrs();
const slots = useSlots();
const forwardedSlots = () => Object.keys(slots).filter(name => name !== 'title');
function bindings() {
  // Drawer 专属选项不传给 Modal，保留原来的可见状态、插槽和业务事件。
  const { placement, rootClassName, ...rest } = attrs;
  return {
    ...rest,
    open: props.open ?? props.visible,
    width: props.width ?? (props.drawer ? 720 : undefined),
    wrapClassName: ['console-dialog', props.wrapClassName, props.rootClassName, rootClassName].filter(Boolean).join(' '),
    centered: true,
    maskClosable: false,
    ...(props.drawer && !slots.footer ? { footer: null } : {}),
  };
}
function cancel(event: MouseEvent) {
  emit('update:open', false);
  emit('update:visible', false);
  emit('cancel', event);
  emit('close', event);
}
</script>

<template>
  <ProConfigProvider>
  <Modal v-bind="bindings()" @ok="emit('ok', $event)" @cancel="cancel">
    <template #title>
      <div class="console-dialog-heading">
        <div class="console-dialog-title"><slot name="title">{{ title }}</slot></div>
        <p class="console-dialog-description">{{ description || dialogDescription(title) }}</p>
      </div>
    </template>
    <template v-for="name in forwardedSlots()" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps || {}" />
    </template>
  </Modal>
  </ProConfigProvider>
</template>
