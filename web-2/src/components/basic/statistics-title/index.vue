<script setup lang="ts">
import { computed, type CSSProperties } from 'vue';
import { Icon } from '@/components/basic/icon';

const props = withDefaults(defineProps<{
  icon: string;
  size?: 16 | 18 | 28 | 32;
  tag?: 'h2' | 'span';
}>(), { tag: 'h2' });
const titleSize = computed(() => props.size ?? (props.tag === 'span' ? 16 : 18));

// 显式绑定字号与间距，避免各页面遗留的 h2 / span 样式改变尺寸。
const titleStyle = computed<CSSProperties>(() => ({
  display: props.tag === 'span' ? 'inline-flex' : 'flex',
  alignItems: 'center',
  gap: titleSize.value >= 28 ? '12px' : '8px',
  fontSize: `${titleSize.value}px`,
  lineHeight: `${titleSize.value + 8}px`,
  fontWeight: props.tag === 'span' ? 400 : 600,
  color: props.tag === 'span' ? 'var(--ui-secondary)' : 'var(--ui-text)',
  margin: 0,
}));
</script>

<template>
  <component :is="tag" class="statistics-title" :style="titleStyle">
    <span class="statistics-title-icon" :style="{ width: `${titleSize}px`, height: `${titleSize}px` }" aria-hidden="true">
      <Icon :icon="icon" :size="titleSize" color="var(--ui-accent)" />
    </span>
    <span class="statistics-title-text"><slot /></span>
  </component>
</template>

<style scoped>
.statistics-title { min-width: 0; vertical-align: middle; }
.statistics-title-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; line-height: 1; }
.statistics-title-text { min-width: 0; overflow-wrap: anywhere; }
</style>
