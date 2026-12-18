<script setup lang="ts">
import { Tooltip } from 'ant-design-vue';
import { QuestionCircleOutlined } from '@ant-design/icons-vue';

withDefaults(defineProps<{ text?: string; label?: string }>(), { label: '查看说明' });
</script>

<template>
  <Tooltip :trigger="['hover', 'focus']" :mouse-enter-delay="0.15" overlay-class-name="console-help-tooltip">
    <template #title><slot>{{ text }}</slot></template>
    <span class="console-help" tabindex="0" role="img" :aria-label="text ? `${label}：${text}` : label">
      <QuestionCircleOutlined />
    </span>
  </Tooltip>
</template>
