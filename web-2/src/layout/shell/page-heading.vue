<script setup lang="ts">
  import { computed } from 'vue';
  import { useRoute } from 'vue-router';
  import { TitleI18n } from '@/components/basic/title-i18n';
  import { pageDescOf } from './nav';

  // 与 Shell 页头同一套结构与样式，区别是主操作由页面通过插槽提供，
  // 因此「标题 + 主操作」稳定在同一行，不依赖 Teleport 找目标节点。
  // demoLabel：右上角是否显示「演示数据」标签，页面可按需关闭。
  withDefaults(defineProps<{ demoLabel?: boolean }>(), { demoLabel: true });
  const route = useRoute();
  const title = computed(() => (route.meta?.title as string) ?? '');
  const desc = computed(() => pageDescOf(route));
</script>

<template>
  <div class="ay-console-heading page-heading">
    <div>
      <div v-if="desc.eyebrow" class="eyebrow">{{ desc.eyebrow }}</div>
      <h1 class="ay-console-title">
        <TitleI18n :title="title" />
      </h1>
      <p v-if="desc.description">{{ desc.description }}</p>
    </div>
    <div class="ay-actions">
      <span v-if="demoLabel" class="sync-label"><i class="dot" />演示数据</span>
      <slot />
    </div>
  </div>
</template>

<style scoped>
  .page-heading {
    align-items: flex-start;
  }

  .page-heading .ay-actions {
    align-items: flex-start;
    padding-top: 2px;
  }
</style>
